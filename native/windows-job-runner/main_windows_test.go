//go:build windows

package main

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var runnerPath string
var runnerDir string
var runnerBuildErr error

func TestMain(m *testing.M) {
	if os.Getenv("TTJR_CHILD_HELPER") == "1" {
		os.Exit(m.Run())
	}
	var err error
	runnerDir, err = os.MkdirTemp("", "ttjr-entry-")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	runnerPath = filepath.Join(runnerDir, "tt-job-runner.exe")
	build := exec.Command("go", "build", "-trimpath", "-o", runnerPath, ".")
	if out, buildErr := build.CombinedOutput(); buildErr != nil {
		runnerBuildErr = fmt.Errorf("build runner: %w: %s", buildErr, out)
		fmt.Fprintln(os.Stderr, runnerBuildErr)
		_ = os.RemoveAll(runnerDir)
		os.Exit(1)
	}
	code := m.Run()
	_ = os.RemoveAll(runnerDir)
	os.Exit(code)
}

// This test is invoked as the synthetic payload by the runner. TTJR_FIXTURE
// selects behavior; no external service, network command, or user process is used.
func TestRunnerProcessFixture(t *testing.T) {
	switch os.Getenv("TTJR_FIXTURE") {
	case "stdin":
		b, err := io.ReadAll(os.Stdin)
		if err != nil {
			os.Exit(91)
		}
		_, _ = fmt.Printf("INPUT_SHA:%x\n", sha256.Sum256(b))
	case "metadata":
		cwd, err := os.Getwd()
		if err != nil {
			os.Exit(98)
		}
		_, _ = fmt.Fprintf(os.Stdout, "CWD:%s\nENV:%s\n", cwd, os.Getenv("TTJR_SPACED_VALUE"))
	case "spoof-output":
		fmt.Fprintln(os.Stdout, "{\"type\":\"cancel\",\"version\":1}")
	case "hold":
		writeOwnedPID(os.Getenv("TTJR_PIDFILE"))
		fmt.Fprintln(os.Stdout, "FIXTURE_HOLD_READY")
		for {
			time.Sleep(time.Second)
		}
	case "descendant":
		fmt.Fprintln(os.Stdout, "DESCENDANT_READY")
		fmt.Fprintln(os.Stderr, "DESCENDANT_STDERR_READY")
		writeOwnedPID(os.Getenv("TTJR_PIDFILE"))
		for {
			time.Sleep(time.Second)
		}
	case "parent-exit":
		writeOwnedPID(os.Getenv("TTJR_PIDFILE"))
		child := exec.Command(os.Args[0], "-test.run=^TestRunnerProcessFixture$")
		child.Env = setEnv(os.Environ(), map[string]string{
			"TTJR_CHILD_HELPER": "1",
			"TTJR_FIXTURE":      "descendant",
			"TTJR_PIDFILE":      os.Getenv("TTJR_DESC_PIDFILE"),
		})
		child.Stdout, child.Stderr = os.Stdout, os.Stderr
		if err := child.Start(); err != nil {
			os.Exit(92)
		}
		fmt.Fprintln(os.Stdout, "PARENT_EXITING")
		time.Sleep(250 * time.Millisecond)
		return
	case "large-output":
		chunk := bytes.Repeat([]byte("x"), 1024*1024)
		for i := 0; i < 16; i++ {
			if _, err := os.Stdout.Write(chunk); err != nil {
				os.Exit(93)
			}
		}
		return
	case "marker":
		if err := os.WriteFile(os.Getenv("TTJR_MARKER"), []byte("ran"), 0600); err != nil {
			os.Exit(95)
		}
		return
	case "exit":
		code, err := strconv.Atoi(os.Getenv("TTJR_EXIT_CODE"))
		if err != nil {
			os.Exit(94)
		}
		os.Exit(code)
	default:
		return
	}
}

func TestRunnerPrivatePipeACLAndFirstInstanceBoundary(t *testing.T) {
	// startFixture verifies all three live handles carry exactly the intended restricted DACL.
	r := startFixture(t, "exit", map[string]string{"TTJR_EXIT_CODE": "0"}, false)
	writeInput(t, r, nil)
	if status := readTerminal(t, r); status.Status != "normal_exit" {
		t.Fatalf("unexpected status: %+v", status)
	}
	waitRunner(t, r, 0)

	// A competing instance must prevent runner startup before the payload can execute.
	runID := newRunID(t)
	names := namedPipeNames(runID)
	competitor := createPipeServer(t, names.Control, windows.PIPE_ACCESS_INBOUND)
	defer windows.CloseHandle(competitor)
	marker := filepath.Join(t.TempDir(), "payload-ran")
	cmd := exec.Command(runnerPath, "--run-id", runID, "--parent-pid", strconv.Itoa(os.Getpid()), "--", mustExecutable(t), "-test.run=^TestRunnerProcessFixture$")
	cmd.Env = setEnv(setEnv(os.Environ(), map[string]string{"TTJR_CHILD_HELPER": "1", "TTJR_FIXTURE": "marker"}), map[string]string{"TTJR_MARKER": marker})
	out, err := cmd.CombinedOutput()
	var ee *exec.ExitError
	if !errors.As(err, &ee) || ee.ExitCode() != 125 {
		t.Fatalf("competing endpoint should fail runner before payload: err=%v output=%q", err, out)
	}
	if _, err := os.Stat(marker); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("payload ran despite first-instance collision: %v", err)
	}
}

func TestRunnerStreamsArbitraryPayloadAndPreservesExitCodes(t *testing.T) {
	payload := []byte{0, 1, 2, 0xff, 'N', 'o', 'd', 'e', '\n', 0xfe}
	r := startFixture(t, "stdin", nil, false)
	writeInput(t, r, payload)
	status := readTerminal(t, r)
	waitRunner(t, r, 0)
	if status.Status != "normal_exit" || status.ExitCode != 0 || !status.TreeEmpty || !status.DirectSignaled || !status.StdoutDrained || !status.StderrDrained {
		t.Fatalf("unexpected terminal frame: %+v", status)
	}
	if !strings.Contains(r.stdout.String(), fmt.Sprintf("INPUT_SHA:%x", sha256.Sum256(payload))) {
		t.Fatalf("payload stdin did not arrive intact: %q", r.stdout.String())
	}

	for _, code := range []int{125, 130} {
		r := startFixture(t, "exit", map[string]string{"TTJR_EXIT_CODE": strconv.Itoa(code)}, false)
		writeInput(t, r, nil)
		status := readTerminal(t, r)
		waitRunner(t, r, 0)
		if status.Status != "normal_exit" || status.ExitCode != code || !status.TreeEmpty || !status.DirectSignaled {
			t.Fatalf("child code %d misclassified: %+v", code, status)
		}
	}
}

func TestRunnerPreservesEnvCwdAndExecutablePathWithSpaces(t *testing.T) {
	source, err := os.ReadFile(mustExecutable(t))
	if err != nil {
		t.Fatal(err)
	}
	helper := filepath.Join(t.TempDir(), "fixture executable with spaces.exe")
	if err := os.WriteFile(helper, source, 0700); err != nil {
		t.Fatal(err)
	}
	wantCWD, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	r := startRunnerCommand(t, []string{helper, "-test.run=^TestRunnerProcessFixture$"}, "metadata", map[string]string{"TTJR_SPACED_VALUE": "profile value with spaces"}, false)
	writeInput(t, r, nil)
	status := readTerminal(t, r)
	waitRunner(t, r, 0)
	if status.Status != "normal_exit" || !status.TreeEmpty || !status.DirectSignaled {
		t.Fatalf("unexpected runner status: %+v", status)
	}
	if !strings.Contains(r.stdout.String(), "CWD:"+wantCWD) || !strings.Contains(r.stdout.String(), "ENV:profile value with spaces") {
		t.Fatalf("runner did not preserve cwd/environment/path quoting: %q", r.stdout.String())
	}
}

func TestRunnerQuotesWindowsArgvWithSpaces(t *testing.T) {
	r := startRunnerCommand(t, []string{"cmd.exe", "/d", "/c", "echo", "argument with spaces"}, "unused", nil, false)
	writeInput(t, r, nil)
	status := readTerminal(t, r)
	waitRunner(t, r, 0)
	if status.Status != "normal_exit" || !strings.Contains(r.stdout.String(), "argument with spaces") {
		t.Fatalf("Windows argv quoting failed: status=%+v output=%q", status, r.stdout.String())
	}
}

func TestRunnerOutputCannotInjectControlStatus(t *testing.T) {
	r := startFixture(t, "spoof-output", nil, false)
	writeInput(t, r, nil)
	status := readTerminal(t, r)
	waitRunner(t, r, 0)
	if status.Status != "normal_exit" || !status.TreeEmpty || !strings.Contains(r.stdout.String(), "{\"type\":\"cancel\",\"version\":1}") {
		t.Fatalf("child output was treated as control or lost: status=%+v stdout=%q", status, r.stdout.String())
	}
}

func TestRunnerCancelAfterParentExitReapsDescendantAndDrainsPipes(t *testing.T) {
	dir := t.TempDir()
	parentPIDPath := filepath.Join(dir, "parent.pid")
	descPIDPath := filepath.Join(dir, "descendant.pid")
	r := startFixture(t, "parent-exit", map[string]string{
		"TTJR_PIDFILE":      parentPIDPath,
		"TTJR_DESC_PIDFILE": descPIDPath,
	}, false)
	writeInput(t, r, nil)
	parent := waitPID(t, parentPIDPath)
	descendant := waitPID(t, descPIDPath)
	if err := waitSignaled(parent, 3*time.Second); err != nil {
		t.Fatalf("fixture direct parent did not exit naturally: %v", err)
	}
	if err := waitStillRunning(descendant); err != nil {
		t.Fatalf("descendant exited before cancellation: %v", err)
	}
	sendCancel(t, r)
	status := readTerminal(t, r)
	waitRunner(t, r, 0)
	if status.Status != "cancelled" || !status.TreeEmpty || !status.DirectSignaled || !status.StdoutDrained || !status.StderrDrained {
		t.Fatalf("cancel not verified: %+v", status)
	}
	if err := waitSignaled(descendant, 3*time.Second); err != nil {
		t.Fatalf("descendant survived Job cancellation: %v", err)
	}
	if !strings.Contains(r.stdout.String(), "PARENT_EXITING") || !strings.Contains(r.stdout.String(), "DESCENDANT_READY") || !strings.Contains(r.stderr.String(), "DESCENDANT_STDERR_READY") {
		t.Fatalf("both process outputs not drained: stdout=%q stderr=%q", r.stdout.String(), r.stderr.String())
	}
}

func TestRunnerMissingEndpointFailsBeforePayload(t *testing.T) {
	runID := newRunID(t)
	names := namedPipeNames(runID)
	marker := filepath.Join(t.TempDir(), "payload-ran")
	cmd := exec.Command(runnerPath, "--run-id", runID, "--parent-pid", strconv.Itoa(os.Getpid()), "--", mustExecutable(t), "-test.run=^TestRunnerProcessFixture$")
	cmd.Env = setEnv(setEnv(os.Environ(), map[string]string{"TTJR_CHILD_HELPER": "1", "TTJR_FIXTURE": "marker"}), map[string]string{"TTJR_MARKER": marker})
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	control, err := openNamedPipe(names.Control, windows.GENERIC_WRITE)
	if err != nil {
		t.Fatal(err)
	}
	defer control.Close()
	statusPipe, err := openNamedPipe(names.Status, windows.GENERIC_READ)
	if err != nil {
		t.Fatal(err)
	}
	defer statusPipe.Close()
	terminal := readFrame(t, bufio.NewReader(statusPipe))
	if terminal.Type != "terminal" || terminal.Status != "failed" || !strings.Contains(terminal.Error, "startup deadline") {
		t.Fatalf("missing stdin endpoint did not fail closed: %+v", terminal)
	}
	waitCommandExit(t, cmd, 125)
	if _, err := os.Stat(marker); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("payload ran without all three endpoints: %v", err)
	}
}

func TestRunnerRejectsWrongPipePeerPIDBeforePayload(t *testing.T) {
	runID := newRunID(t)
	names := namedPipeNames(runID)
	marker := filepath.Join(t.TempDir(), "payload-ran")
	cmd := exec.Command(runnerPath, "--run-id", runID, "--parent-pid", strconv.Itoa(os.Getpid()), "--", mustExecutable(t), "-test.run=^TestRunnerProcessFixture$")
	cmd.Env = setEnv(setEnv(os.Environ(), map[string]string{"TTJR_CHILD_HELPER": "1", "TTJR_FIXTURE": "marker"}), map[string]string{"TTJR_MARKER": marker})
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	rogue := exec.Command(mustExecutable(t), "-test.run=^TestRunnerRoguePipeClient$")
	rogue.Env = setEnv(setEnv(os.Environ(), map[string]string{"TTJR_CHILD_HELPER": "1"}), map[string]string{"TTJR_ROGUE_PIPE": names.Control})
	if err := rogue.Start(); err != nil {
		_ = cmd.Process.Kill()
		t.Fatal(err)
	}
	statusPipe, err := openNamedPipe(names.Status, windows.GENERIC_READ)
	if err != nil {
		_ = rogue.Process.Kill()
		_ = rogue.Wait()
		t.Fatal(err)
	}
	defer statusPipe.Close()
	input, err := openNamedPipe(names.Stdin, windows.GENERIC_WRITE)
	if err != nil {
		_ = rogue.Process.Kill()
		_ = rogue.Wait()
		t.Fatal(err)
	}
	_ = input.Close()
	terminal := readFrame(t, bufio.NewReader(statusPipe))
	if terminal.Type != "terminal" || terminal.Status != "failed" || !strings.Contains(terminal.Error, "PID mismatch") {
		t.Fatalf("wrong peer PID was not rejected: %+v", terminal)
	}
	waitCommandExit(t, cmd, 125)
	_ = rogue.Process.Kill()
	_ = rogue.Wait()
	if _, err := os.Stat(marker); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("payload ran after wrong peer connection: %v", err)
	}
}

func TestRunnerRoguePipeClient(t *testing.T) {
	name := os.Getenv("TTJR_ROGUE_PIPE")
	if name == "" {
		return
	}
	f, err := openNamedPipe(name, windows.GENERIC_WRITE)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	_, _ = f.Write([]byte("rogue\n"))
	time.Sleep(100 * time.Millisecond)
}

func TestRunnerControlFaultFailsClosedAndReapsOwnedChild(t *testing.T) {
	pidfile := filepath.Join(t.TempDir(), "child.pid")
	r := startFixture(t, "hold", map[string]string{"TTJR_PIDFILE": pidfile}, false)
	writeInput(t, r, nil)
	child := waitPID(t, pidfile)
	_, err := io.WriteString(r.control, "{\"type\":\"cancel\",\"version\":999}\n")
	if err != nil {
		t.Fatal(err)
	}
	status := readTerminal(t, r)
	waitRunner(t, r, 125)
	if status.Status != "failed" || !status.TreeEmpty || !status.DirectSignaled {
		t.Fatalf("control fault was not explicit and reaped: %+v", status)
	}
	if err := waitSignaled(child, 3*time.Second); err != nil {
		t.Fatalf("owned child survived control fault: %v", err)
	}
}

func TestRunnerParentEOFReapsChildAndReportsVerifiedStatus(t *testing.T) {
	pidfile := filepath.Join(t.TempDir(), "child.pid")
	r := startFixture(t, "hold", map[string]string{"TTJR_PIDFILE": pidfile}, false)
	writeInput(t, r, nil)
	child := waitPID(t, pidfile)
	if err := r.control.Close(); err != nil {
		t.Fatal(err)
	}
	r.control = nil
	status := readTerminal(t, r)
	waitRunner(t, r, 0)
	if status.Status != "cancelled" || !status.TreeEmpty || !status.DirectSignaled {
		t.Fatalf("parent EOF cleanup was not verified: %+v", status)
	}
	if err := waitSignaled(child, 3*time.Second); err != nil {
		t.Fatalf("parent EOF did not close owned Job: %v", err)
	}
}

func TestRunnerOutputBackpressureIsBoundedAndTruncated(t *testing.T) {
	r := startFixture(t, "large-output", nil, true)
	writeInput(t, r, nil)
	status := readTerminalWithin(t, r, outputIdleTimeout+jobCleanupGrace+directProcessGrace+cancellationDrainDeadline+time.Second)
	waitRunner(t, r, 125)
	if status.Status != "failed" || !status.Truncated || status.StdoutDrained {
		t.Fatalf("backpressure was not bounded/fail-closed: %+v", status)
	}
}

func TestRunnerCrashClosesOnlyItsJobAndNeighborContinues(t *testing.T) {
	pidfile := filepath.Join(t.TempDir(), "crash-child.pid")
	crashed := startFixture(t, "hold", map[string]string{"TTJR_PIDFILE": pidfile}, false)
	writeInput(t, crashed, nil)
	child := waitPID(t, pidfile)
	neighbor := startFixture(t, "exit", map[string]string{"TTJR_EXIT_CODE": "7"}, false)
	writeInput(t, neighbor, nil)

	if err := crashed.cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	if err := crashed.cmd.Wait(); err == nil {
		t.Fatal("runner crash unexpectedly returned success")
	}
	if err := waitSignaled(child, 3*time.Second); err != nil {
		t.Fatalf("runner crash did not trigger kill-on-close: %v", err)
	}
	status := readTerminal(t, neighbor)
	waitRunner(t, neighbor, 0)
	if status.Status != "normal_exit" || status.ExitCode != 7 || !status.TreeEmpty {
		t.Fatalf("neighbor Job was affected: %+v", status)
	}
}

func startFixture(t *testing.T, mode string, extra map[string]string, noStdoutReader bool) *runHarness {
	t.Helper()
	return startRunnerCommand(t, []string{mustExecutable(t), "-test.run=^TestRunnerProcessFixture$"}, mode, extra, noStdoutReader)
}

func startRunnerCommand(t *testing.T, payloadCommand []string, mode string, extra map[string]string, noStdoutReader bool) *runHarness {
	t.Helper()
	if runnerBuildErr != nil {
		t.Fatal(runnerBuildErr)
	}
	runID := newRunID(t)
	names := namedPipeNames(runID)
	args := []string{"--run-id", runID, "--parent-pid", strconv.Itoa(os.Getpid()), "--"}
	args = append(args, payloadCommand...)
	cmd := exec.Command(runnerPath, args...)
	env := setEnv(os.Environ(), map[string]string{"TTJR_CHILD_HELPER": "1", "TTJR_FIXTURE": mode})
	cmd.Env = setEnv(env, extra)
	var stdout bytes.Buffer
	if noStdoutReader {
		if _, err := cmd.StdoutPipe(); err != nil {
			t.Fatal(err)
		}
	} else {
		cmd.Stdout = &stdout
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	control, err := openNamedPipe(names.Control, windows.GENERIC_WRITE)
	if err != nil {
		t.Fatalf("connect control: %v", err)
	}
	statusPipe, err := openNamedPipe(names.Status, windows.GENERIC_READ)
	if err != nil {
		_ = control.Close()
		t.Fatalf("connect status: %v", err)
	}
	input, err := openNamedPipe(names.Stdin, windows.GENERIC_WRITE)
	if err != nil {
		_ = control.Close()
		_ = statusPipe.Close()
		t.Fatalf("connect stdin: %v", err)
	}
	verifyPrivatePipeACL(t, control)
	verifyPrivatePipeACL(t, statusPipe)
	verifyPrivatePipeACL(t, input)
	controlReader := bufio.NewReader(statusPipe)
	ready := readFrame(t, controlReader)
	if ready.Type != "ready" || ready.Version != controlVersion {
		t.Fatalf("invalid ready frame: %+v", ready)
	}
	r := &runHarness{cmd: cmd, runID: runID, control: control, status: statusPipe, input: input, controlReader: controlReader, stdout: &stdout, stderr: &stderr}
	t.Cleanup(func() {
		if r.input != nil {
			_ = r.input.Close()
		}
		if r.control != nil {
			_ = r.control.Close()
		}
		if r.status != nil {
			_ = r.status.Close()
		}
		if r.cmd.Process != nil && r.cmd.ProcessState == nil {
			_ = r.cmd.Process.Kill()
			_ = r.cmd.Wait()
		}
	})
	return r
}

type runHarness struct {
	runID         string
	cmd           *exec.Cmd
	control       *os.File
	status        *os.File
	input         *os.File
	controlReader *bufio.Reader
	stdout        *bytes.Buffer
	stderr        *bytes.Buffer
	phases        []string
}

func verifyPrivatePipeACL(t *testing.T, f *os.File) {
	t.Helper()
	sd, err := windows.GetSecurityInfo(windows.Handle(f.Fd()), windows.SE_KERNEL_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatalf("query named-pipe DACL: %v", err)
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		t.Fatalf("read named-pipe DACL: %v", err)
	}
	if dacl == nil || dacl.AceCount != 2 {
		t.Fatalf("unexpected pipe DACL ACE count: %#v", dacl)
	}
	current, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	system, err := windows.StringToSid("S-1-5-18")
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for i := uint32(0); i < uint32(dacl.AceCount); i++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if err := windows.GetAce(dacl, i, &ace); err != nil {
			t.Fatalf("read DACL ACE: %v", err)
		}
		if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE || ace.Mask != 0x001f01ff {
			t.Fatalf("unexpected DACL ACE type/mask: %+v", ace)
		}
		sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		seen[sid.String()] = true
	}
	if !seen[current.User.Sid.String()] || !seen[system.String()] {
		t.Fatalf("pipe DACL does not restrict access to current user and SYSTEM: %v", seen)
	}
	if seen["S-1-1-0"] || seen["S-1-5-11"] {
		t.Fatalf("pipe DACL includes broad principal: %v", seen)
	}
}

func writeInput(t *testing.T, r *runHarness, payload []byte) {
	t.Helper()
	if r.input == nil {
		return
	}
	if len(payload) > 0 {
		if _, err := r.input.Write(payload); err != nil {
			t.Fatal(err)
		}
	}
	if err := r.input.Close(); err != nil {
		t.Fatal(err)
	}
	r.input = nil
}

func sendCancel(t *testing.T, r *runHarness) {
	t.Helper()
	b, _ := json.Marshal(frame{Type: "cancel", Version: controlVersion})
	if _, err := r.control.Write(append(b, '\n')); err != nil {
		t.Fatal(err)
	}
}

func readTerminal(t *testing.T, r *runHarness) frame {
	t.Helper()
	return readTerminalWithin(t, r, 5*time.Second)
}

func readTerminalWithin(t *testing.T, r *runHarness, limit time.Duration) frame {
	t.Helper()
	type response struct {
		f   frame
		err error
	}
	got := make(chan response, 1)
	go func() {
		for {
			line, err := r.controlReader.ReadString('\n')
			if err != nil {
				got <- response{err: err}
				return
			}
			var f frame
			if err := json.Unmarshal([]byte(line), &f); err != nil {
				got <- response{err: err}
				return
			}
			if f.Type == "phase" {
				r.phases = append(r.phases, f.Command)
				continue
			}
			got <- response{f: f}
			return
		}
	}()
	select {
	case x := <-got:
		if x.err != nil {
			t.Fatalf("read protocol frame: %v; phases=%v", x.err, r.phases)
		}
		if x.f.Type != "terminal" {
			t.Fatalf("expected terminal frame, got %+v; phases=%v", x.f, r.phases)
		}
		return x.f
	case <-time.After(limit):
		if r.control != nil {
			_ = r.control.Close()
			r.control = nil
		}
		t.Fatalf("runner did not send terminal response; phases=%v stdout=%q stderr=%q", r.phases, r.stdout.String(), r.stderr.String())
	}
	return frame{}
}

func readFrame(t *testing.T, r *bufio.Reader) frame {
	t.Helper()
	line, err := r.ReadString('\n')
	if err != nil {
		t.Fatalf("read protocol frame: %v", err)
	}
	var f frame
	if err := json.Unmarshal([]byte(line), &f); err != nil {
		t.Fatalf("invalid frame %q: %v", line, err)
	}
	return f
}

func waitCommandExit(t *testing.T, cmd *exec.Cmd, want int) {
	t.Helper()
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		var ee *exec.ExitError
		if !errors.As(err, &ee) || ee.ExitCode() != want {
			t.Fatalf("command exit: want %d got %v", want, err)
		}
	case <-time.After(7 * time.Second):
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		t.Fatalf("command did not exit within bounded startup window")
	}
}

func waitRunner(t *testing.T, r *runHarness, want int) {
	t.Helper()
	done := make(chan error, 1)
	go func() { done <- r.cmd.Wait() }()
	select {
	case err := <-done:
		if want == 0 && err != nil {
			t.Fatalf("runner failed: %v stdout=%q stderr=%q", err, r.stdout.String(), r.stderr.String())
		}
		if want != 0 {
			var ee *exec.ExitError
			if !errors.As(err, &ee) || ee.ExitCode() != want {
				t.Fatalf("runner exit: want %d got %v", want, err)
			}
		}
	case <-time.After(5 * time.Second):
		_ = r.cmd.Process.Kill()
		t.Fatal("runner process did not exit within 5s")
	}
}

func newRunID(t *testing.T) string {
	t.Helper()
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		t.Fatal(err)
	}
	return hex.EncodeToString(b[:])
}

func pipeNames(t *testing.T) (string, string, string) {
	t.Helper()
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		t.Fatal(err)
	}
	base := `\\.\pipe\ttjr-` + hex.EncodeToString(b[:])
	return base + "-control-in", base + "-status-out", base + "-stdin"
}

func createPipeServer(t *testing.T, name string, access uint32) windows.Handle {
	t.Helper()
	p, err := windows.UTF16PtrFromString(name)
	if err != nil {
		t.Fatal(err)
	}
	h, err := windows.CreateNamedPipe(p, access, windows.PIPE_TYPE_BYTE|windows.PIPE_READMODE_BYTE|windows.PIPE_WAIT, 1, 1<<16, 1<<16, 0, nil)
	if err != nil {
		t.Fatalf("CreateNamedPipe: %v", err)
	}
	return h
}

func connectPipe(t *testing.T, h windows.Handle) {
	t.Helper()
	err := windows.ConnectNamedPipe(h, nil)
	if err != nil && !errors.Is(err, windows.ERROR_PIPE_CONNECTED) {
		t.Fatalf("ConnectNamedPipe: %v", err)
	}
}

func waitPID(t *testing.T, path string) windows.Handle {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		b, err := os.ReadFile(path)
		if err == nil && len(strings.TrimSpace(string(b))) != 0 {
			pid, e := strconv.ParseUint(strings.TrimSpace(string(b)), 10, 32)
			if e != nil {
				t.Fatal(e)
			}
			h, e := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
			if e != nil {
				t.Fatal(e)
			}
			return h
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for synthetic fixture pid at %s", path)
	return 0
}

func waitSignaled(h windows.Handle, timeout time.Duration) error {
	defer windows.CloseHandle(h)
	state, err := windows.WaitForSingleObject(h, uint32(timeout/time.Millisecond))
	if err != nil {
		return err
	}
	if state != uint32(windows.WAIT_OBJECT_0) {
		return fmt.Errorf("wait status %d", state)
	}
	return nil
}

func waitStillRunning(h windows.Handle) error {
	state, err := windows.WaitForSingleObject(h, 0)
	if err != nil {
		return err
	}
	if state != uint32(windows.WAIT_TIMEOUT) {
		return fmt.Errorf("wait status %d", state)
	}
	return nil
}

func mustExecutable(t *testing.T) string {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	return exe
}

func writeOwnedPID(path string) {
	if path == "" {
		os.Exit(96)
	}
	if err := os.WriteFile(path, []byte(strconv.Itoa(os.Getpid())), 0600); err != nil {
		os.Exit(97)
	}
}

func setEnv(env []string, values map[string]string) []string {
	for key, value := range values {
		prefix := key + "="
		filtered := env[:0]
		for _, entry := range env {
			if !strings.HasPrefix(strings.ToUpper(entry), strings.ToUpper(prefix)) {
				filtered = append(filtered, entry)
			}
		}
		env = append(filtered, prefix+value)
	}
	return env
}
