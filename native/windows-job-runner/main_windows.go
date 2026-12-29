//go:build windows

// Command tt-job-runner is a Windows process-tree runner.
// The parent provides two private per-run named pipes: a bidirectional control
// pipe and a separate byte-stream stdin pipe. Child stdout/stderr remain data
// streams and cannot carry runner status or cancellation commands.
package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	jobCleanupGrace           = 2 * time.Second
	directProcessGrace        = 2 * time.Second
	outputIdleTimeout         = 5 * time.Second
	drainHardDeadline         = 30 * time.Second
	cancellationDrainDeadline = 2 * time.Second
	startupGrace              = 5 * time.Second
	controlVersion            = 1
	runnerVersion             = "1.0.0"
)

type accounting struct {
	TotalUserTime, TotalKernelTime, ThisPeriodTotalUserTime, ThisPeriodTotalKernelTime int64
	TotalPageFaultCount, TotalProcesses, ActiveProcesses, TotalTerminatedProcesses     uint32
}

type frame struct {
	Type           string `json:"type"`
	Version        int    `json:"version,omitempty"`
	RunnerVersion  string `json:"runnerVersion,omitempty"`
	Command        string `json:"command,omitempty"`
	Status         string `json:"status,omitempty"`
	ExitCode       int    `json:"exitCode"`
	TreeEmpty      bool   `json:"treeEmpty"`
	DirectSignaled bool   `json:"directSignaled"`
	StdoutDrained  bool   `json:"stdoutDrained"`
	StderrDrained  bool   `json:"stderrDrained"`
	Truncated      bool   `json:"truncated"`
	Error          string `json:"error,omitempty"`
}

type drainResult struct {
	Stream string
	Err    error
}

// Collector state is metadata only; never retain payloads or OS error text.
type collectorState struct {
	mu              sync.Mutex
	phase           string
	since, progress time.Time
	eof             bool
}

func (s *collectorState) begin(phase string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.phase, s.since = phase, time.Now()
}

func (s *collectorState) end(n int, eof bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if n > 0 {
		s.progress = time.Now()
	}
	s.eof = s.eof || eof
	s.phase, s.since = "idle", time.Now()
}

func (s *collectorState) diagnostic(name string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	phase := s.phase
	if phase == "" {
		phase = "pending"
	}
	age, progressAge := int64(0), int64(-1)
	if !s.since.IsZero() {
		age = time.Since(s.since).Milliseconds()
	}
	if !s.progress.IsZero() {
		progressAge = time.Since(s.progress).Milliseconds()
	}
	return fmt.Sprintf("%s phase=%s eof=%t phaseAgeMs=%d lastProgressAgeMs=%d", name, phase, s.eof, age, progressAge)
}

type trackedReader struct {
	src   io.Reader
	state *collectorState
}

func (r *trackedReader) Read(p []byte) (int, error) {
	r.state.begin("read")
	n, err := r.src.Read(p)
	r.state.end(n, errors.Is(err, io.EOF))
	return n, err
}

type trackedWriter struct {
	dst     io.Writer
	state   *collectorState
	started atomic.Int64
}

func (w *trackedWriter) Write(p []byte) (int, error) {
	w.state.begin("write")
	w.started.Store(time.Now().UnixNano())
	n, err := w.dst.Write(p)
	w.started.Store(0)
	w.state.end(n, false)
	return n, err
}

type result struct {
	Status         string
	ExitCode       int
	TreeEmpty      bool
	DirectSignaled bool
	StdoutDrained  bool
	StderrDrained  bool
	Truncated      bool
	Err            error
}

func main() {
	r := run(os.Args[1:])
	code := 0
	if r.Status == "failed" {
		code = 125
	}
	os.Exit(code)
}

func run(args []string) result {
	fs := flag.NewFlagSet("tt-job-runner", flag.ContinueOnError)
	runID := fs.String("run-id", "", "unique 128-bit hex run identifier")
	parentPID := fs.Uint("parent-pid", 0, "expected direct parent process id")
	if err := fs.Parse(args); err != nil {
		return result{Status: "failed", Err: err}
	}
	command := fs.Args()
	if len(command) == 0 {
		return result{Status: "failed", Err: errors.New("missing command after options")}
	}
	if !validRunID(*runID) || *parentPID == 0 || *parentPID > uint(^uint32(0)) {
		return result{Status: "failed", Err: errors.New("valid run-id and parent-pid are required")}
	}
	expectedParent := uint32(*parentPID)
	if uint32(os.Getppid()) != expectedParent {
		return result{Status: "failed", Err: fmt.Errorf("declared parent PID %d does not match actual parent %d", expectedParent, os.Getppid())}
	}

	names := namedPipeNames(*runID)
	security, err := currentUserPipeSecurity()
	if err != nil {
		return result{Status: "failed", Err: fmt.Errorf("build pipe security descriptor: %w", err)}
	}
	controlHandle, err := createPrivatePipe(names.Control, windows.PIPE_ACCESS_INBOUND, security)
	if err != nil {
		return result{Status: "failed", Err: fmt.Errorf("create first-instance control pipe: %w", err)}
	}
	statusHandle, err := createPrivatePipe(names.Status, windows.PIPE_ACCESS_OUTBOUND, security)
	if err != nil {
		closeHandles(controlHandle)
		return result{Status: "failed", Err: fmt.Errorf("create first-instance status pipe: %w", err)}
	}
	stdinHandle, err := createPrivatePipe(names.Stdin, windows.PIPE_ACCESS_INBOUND, security)
	if err != nil {
		closeHandles(controlHandle, statusHandle)
		return result{Status: "failed", Err: fmt.Errorf("create first-instance stdin pipe: %w", err)}
	}
	accepted, acceptErr := acceptAndVerify(expectedParent, map[string]windows.Handle{
		"control": controlHandle, "status": statusHandle, "stdin": stdinHandle,
	}, startupGrace)
	if acceptErr != nil {
		if accepted["status"] == expectedParent {
			statusFile := os.NewFile(uintptr(statusHandle), "runner-status")
			_ = writeFrameTo(statusFile, frame{Type: "terminal", Status: "failed", Error: acceptErr.Error()})
			_ = statusFile.Close()
			statusHandle = 0
		}
		closeHandles(controlHandle, statusHandle, stdinHandle)
		return result{Status: "failed", Err: acceptErr}
	}

	control := os.NewFile(uintptr(controlHandle), "runner-control")
	statusPipe := os.NewFile(uintptr(statusHandle), "runner-status")
	defer control.Close()
	defer statusPipe.Close()
	defer closeHandles(stdinHandle)
	ctl := bufio.NewReader(control)
	writeFrame := func(f frame) error { return writeFrameTo(statusPipe, f) }
	fail := func(err error) result {
		r := result{Status: "failed", Err: err}
		_ = writeFrame(frame{Type: "terminal", Status: r.Status, Error: err.Error()})
		return r
	}
	if err := writeFrame(frame{Type: "ready", Version: controlVersion, RunnerVersion: runnerVersion}); err != nil {
		return fail(fmt.Errorf("write ready frame: %w", err))
	}
	if err := windows.SetHandleInformation(stdinHandle, windows.HANDLE_FLAG_INHERIT, windows.HANDLE_FLAG_INHERIT); err != nil {
		return fail(fmt.Errorf("prepare child stdin handle: %w", err))
	}
	outR, outW, err := makePipe()
	if err != nil {
		return fail(fmt.Errorf("create stdout pipe: %w", err))
	}
	errR, errW, err := makePipe()
	if err != nil {
		closeHandles(outR, outW)
		return fail(fmt.Errorf("create stderr pipe: %w", err))
	}

	job, err := createJob()
	if err != nil {
		closeHandles(outR, errR)
		return fail(fmt.Errorf("create Job: %w", err))
	}
	defer func() {
		if job != 0 {
			_ = windows.CloseHandle(job)
		}
	}()

	pi, err := startSuspended(command, stdinHandle, outW, errW)
	closeHandles(outW, errW)
	if err != nil {
		closeHandles(outR, errR)
		return fail(fmt.Errorf("CreateProcess suspended: %w", err))
	}
	defer closeHandles(pi.Process, pi.Thread)
	// Child stdin is a live byte pipe, independent from the control protocol.
	_ = windows.CloseHandle(stdinHandle)
	stdinHandle = 0
	if err := windows.AssignProcessToJobObject(job, pi.Process); err != nil {
		cleanupErr := terminateAndReap(pi.Process, 125, directProcessGrace)
		closeHandles(outR, errR)
		return fail(errors.Join(fmt.Errorf("assign suspended process to Job (not resumed): %w", err), cleanupErr))
	}
	if _, err := windows.ResumeThread(pi.Thread); err != nil {
		termErr := windows.TerminateJobObject(job, 125)
		emptyErr := waitForEmpty(job, jobCleanupGrace)
		directErr := waitDirect(pi.Process, directProcessGrace)
		closeHandles(outR, errR)
		return fail(errors.Join(fmt.Errorf("resume assigned process: %w", err), termErr, emptyErr, directErr))
	}
	if err := writeFrame(frame{Type: "phase", Command: "process_resumed"}); err != nil {
		_ = windows.TerminateJobObject(job, 125)
		_ = waitForEmpty(job, jobCleanupGrace)
		_ = waitDirect(pi.Process, directProcessGrace)
		return fail(fmt.Errorf("write process-resumed phase: %w", err))
	}

	readerDone := make(chan drainResult, 2)
	stdoutWriter := &trackedWriter{dst: os.Stdout, state: &collectorState{}}
	stderrWriter := &trackedWriter{dst: os.Stderr, state: &collectorState{}}
	go drainChildOutput(outR, stdoutWriter, "stdout", readerDone)
	go drainChildOutput(errR, stderrWriter, "stderr", readerDone)

	cancel := make(chan error, 1)
	go readControl(ctl, cancel)
	cancelled, waitErr := monitorJob(job, pi.Process, cancel, stdoutWriter, stderrWriter)
	if waitErr != nil {
		termErr := windows.TerminateJobObject(job, 125)
		if termErr != nil {
			_ = windows.CloseHandle(job)
			job = 0
			waitErr = errors.Join(waitErr, fmt.Errorf("terminate Job: %w", termErr))
		} else {
			waitErr = errors.Join(waitErr, waitForEmpty(job, jobCleanupGrace))
		}
		waitErr = errors.Join(waitErr, waitDirect(pi.Process, directProcessGrace))
	}

	if job != 0 {
		active, err := activeCount(job)
		if err == nil && active == 0 && waitDirect(pi.Process, 0) == nil {
			waitErr = errors.Join(waitErr, writeFrame(frame{Type: "phase", Command: "job_empty"}))
		}
	}
	hard := drainHardDeadline
	if cancelled || waitErr != nil {
		hard = cancellationDrainDeadline
	}
	outDone, errDone, drainErr := waitReadersControlled(readerDone, outputIdleTimeout, hard, stdoutWriter, stderrWriter, cancel, &cancelled)
	var childExit uint32
	exitErr := windows.GetExitCodeProcess(pi.Process, &childExit)
	waitErr = errors.Join(waitErr, drainErr, exitErr)
	treeEmpty := false
	if job != 0 {
		active, qerr := activeCount(job)
		if qerr == nil {
			treeEmpty = active == 0
		} else {
			waitErr = errors.Join(waitErr, fmt.Errorf("query final Job active count: %w", qerr))
		}
	}
	directSignaled := waitDirect(pi.Process, 0) == nil
	if !treeEmpty || !directSignaled {
		waitErr = errors.Join(waitErr, fmt.Errorf("ownership completion unverified: treeEmpty=%t directSignaled=%t", treeEmpty, directSignaled))
	}
	status := "normal_exit"
	if cancelled {
		status = "cancelled"
	}
	if waitErr != nil {
		status = "failed"
	}
	r := result{Status: status, ExitCode: int(childExit), TreeEmpty: treeEmpty, DirectSignaled: directSignaled, StdoutDrained: outDone, StderrDrained: errDone, Truncated: !outDone || !errDone || drainErr != nil, Err: waitErr}
	f := frame{Type: "terminal", Status: r.Status, ExitCode: r.ExitCode, TreeEmpty: r.TreeEmpty, DirectSignaled: r.DirectSignaled, StdoutDrained: r.StdoutDrained, StderrDrained: r.StderrDrained, Truncated: r.Truncated}
	if waitErr != nil {
		f.Error = waitErr.Error()
	}
	if err := writeFrame(f); err != nil {
		r.Status = "failed"
		r.Err = errors.Join(r.Err, fmt.Errorf("write terminal status: %w", err))
	}
	return r
}

type pipeEndpoints struct{ Control, Status, Stdin string }

type pipeAcceptResult struct {
	Name string
	PID  uint32
	Err  error
}

func validRunID(id string) bool {
	if len(id) != 32 {
		return false
	}
	for _, c := range id {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
			return false
		}
	}
	return true
}

func namedPipeNames(runID string) pipeEndpoints {
	base := "\\\\.\\pipe\\terminal-toolkit-job-v1-" + strings.ToLower(runID)
	return pipeEndpoints{Control: base + "-control", Status: base + "-status", Stdin: base + "-stdin"}
}

func currentUserPipeSecurity() (*windows.SECURITY_DESCRIPTOR, error) {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	sid := user.User.Sid.String()
	sddl := fmt.Sprintf("O:%sG:%sD:P(A;;GA;;;SY)(A;;GA;;;%s)", sid, sid, sid)
	return windows.SecurityDescriptorFromString(sddl)
}

func createPrivatePipe(name string, access uint32, sd *windows.SECURITY_DESCRIPTOR) (windows.Handle, error) {
	p, err := windows.UTF16PtrFromString(name)
	if err != nil {
		return 0, err
	}
	sa := windows.SecurityAttributes{Length: uint32(unsafe.Sizeof(windows.SecurityAttributes{})), SecurityDescriptor: sd}
	flags := access | windows.FILE_FLAG_FIRST_PIPE_INSTANCE
	mode := uint32(windows.PIPE_TYPE_BYTE | windows.PIPE_READMODE_BYTE | windows.PIPE_WAIT | windows.PIPE_REJECT_REMOTE_CLIENTS)
	return windows.CreateNamedPipe(p, flags, mode, 1, 1<<16, 1<<16, 0, &sa)
}

func acceptAndVerify(expected uint32, endpoints map[string]windows.Handle, timeout time.Duration) (map[string]uint32, error) {
	accepted := make(map[string]uint32, len(endpoints))
	results := make(chan pipeAcceptResult, len(endpoints))
	for name, h := range endpoints {
		go func(name string, h windows.Handle) {
			err := windows.ConnectNamedPipe(h, nil)
			if err != nil && err != windows.ERROR_PIPE_CONNECTED {
				results <- pipeAcceptResult{Name: name, Err: err}
				return
			}
			var pid uint32
			if err := windows.GetNamedPipeClientProcessId(h, &pid); err != nil {
				results <- pipeAcceptResult{Name: name, Err: fmt.Errorf("query %s client PID: %w", name, err)}
				return
			}
			results <- pipeAcceptResult{Name: name, PID: pid}
		}(name, h)
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for len(accepted) < len(endpoints) {
		select {
		case r := <-results:
			if r.Err != nil {
				for _, h := range endpoints {
					_ = windows.CancelIoEx(h, nil)
				}
				return accepted, fmt.Errorf("accept %s pipe: %w", r.Name, r.Err)
			}
			accepted[r.Name] = r.PID
		case <-timer.C:
			for _, h := range endpoints {
				_ = windows.CancelIoEx(h, nil)
			}
			return accepted, fmt.Errorf("private pipe startup deadline exceeded; connected=%v", accepted)
		}
	}
	for name, pid := range accepted {
		if pid != expected {
			return accepted, fmt.Errorf("%s pipe client PID mismatch: want %d got %d", name, expected, pid)
		}
	}
	return accepted, nil
}

func writeFrameTo(dst io.Writer, f frame) error {
	b, err := json.Marshal(f)
	if err != nil {
		return err
	}
	b = append(b, '\n')
	_, err = dst.Write(b)
	return err
}

func readControl(r *bufio.Reader, cancel chan<- error) {
	line, err := r.ReadString('\n')
	if err != nil && err != io.EOF {
		cancel <- fmt.Errorf("read control: %w", err)
		return
	}
	if err == io.EOF && len(line) == 0 {
		cancel <- nil
		return
	}
	var f frame
	if json.Unmarshal([]byte(strings.TrimSpace(line)), &f) != nil || f.Type != "cancel" || f.Version != controlVersion {
		cancel <- fmt.Errorf("invalid control frame")
		return
	}
	cancel <- nil
}

func monitorJob(job, process windows.Handle, cancel <-chan error, writers ...*trackedWriter) (bool, error) {
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case controlErr := <-cancel:
			if controlErr != nil {
				return false, controlErr
			}
			if err := windows.TerminateJobObject(job, 130); err != nil {
				return true, fmt.Errorf("terminate Job: %w", err)
			}
			if err := waitForEmpty(job, jobCleanupGrace); err != nil {
				return true, err
			}
			if err := waitDirect(process, directProcessGrace); err != nil {
				return true, err
			}
			return true, nil
		case <-ticker.C:
			if err := outputBackpressure(outputIdleTimeout, writers...); err != nil {
				return false, err
			}
			active, err := activeCount(job)
			if err != nil {
				return false, fmt.Errorf("query Job: %w", err)
			}
			state, err := windows.WaitForSingleObject(process, 0)
			if err != nil {
				return false, fmt.Errorf("wait direct process: %w", err)
			}
			if active == 0 && state == uint32(windows.WAIT_OBJECT_0) {
				return false, nil
			}
		}
	}
}

// The same write-age threshold applies before and after Job completion.
func outputBackpressure(grace time.Duration, writers ...*trackedWriter) error {
	for _, writer := range writers {
		started := writer.started.Load()
		if started != 0 && time.Since(time.Unix(0, started)) >= grace {
			return fmt.Errorf("output backpressure exceeded %s", grace)
		}
	}
	return nil
}

// Idle is measured independently per unfinished stream, starting no earlier
// than drain entry. A write already blocked before entry retains its age.
func (s *collectorState) idleAt(now, entry time.Time, idle time.Duration) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	last := entry
	if s.progress.After(last) {
		last = s.progress
	}
	return now.Sub(last) >= idle
}

func waitReaders(done <-chan drainResult, idle, hard time.Duration, stdout, stderr *trackedWriter) (bool, bool, error) {
	return waitReadersControlled(done, idle, hard, stdout, stderr, nil, new(bool))
}

func waitReadersControlled(done <-chan drainResult, idle, hard time.Duration, stdout, stderr *trackedWriter, cancel <-chan error, cancelled *bool) (bool, bool, error) {
	entry := time.Now()
	deadline := entry.Add(hard)
	timer := time.NewTimer(hard)
	defer timer.Stop()
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	out, errOut := false, false
	var drainErr error
	for !out || !errOut {
		select {
		case controlErr := <-cancel:
			cancel = nil
			if controlErr != nil {
				drainErr = errors.Join(drainErr, controlErr)
			} else {
				*cancelled = true
			}
			shorter := time.Now().Add(cancellationDrainDeadline)
			if shorter.Before(deadline) {
				deadline = shorter
				timer.Reset(time.Until(deadline))
			}
		case r := <-done:
			if r.Stream == "stdout" {
				out = true
			} else if r.Stream == "stderr" {
				errOut = true
			}
			if r.Err != nil {
				drainErr = errors.Join(drainErr, fmt.Errorf("%s collector: %w", r.Stream, r.Err))
			}
		case <-ticker.C:
			if err := outputBackpressure(idle, stdout, stderr); err != nil {
				return out, errOut, errors.Join(err, fmt.Errorf("output drain incomplete: %s; %s", stdout.state.diagnostic("stdout"), stderr.state.diagnostic("stderr")), drainErr)
			}
			if (!out && stdout.state.idleAt(time.Now(), entry, idle)) || (!errOut && stderr.state.idleAt(time.Now(), entry, idle)) {
				return out, errOut, errors.Join(fmt.Errorf("output drain idle timeout: %s; %s", stdout.state.diagnostic("stdout"), stderr.state.diagnostic("stderr")), drainErr)
			}
		case <-timer.C:
			return out, errOut, errors.Join(fmt.Errorf("output drain deadline exceeded: hard deadline: %s; %s", stdout.state.diagnostic("stdout"), stderr.state.diagnostic("stderr")), outputBackpressure(idle, stdout, stderr), drainErr)
		}
	}
	return out, errOut, drainErr
}

func drainChildOutput(handle windows.Handle, dst *trackedWriter, name string, done chan<- drainResult) {
	f := os.NewFile(uintptr(handle), "child-"+name)
	_, copyErr := io.Copy(dst, &trackedReader{src: f, state: dst.state})
	dst.state.begin("close")
	closeErr := f.Close()
	dst.state.begin("done")
	done <- drainResult{Stream: name, Err: errors.Join(copyErr, closeErr)}
}

func createJob() (windows.Handle, error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return 0, err
	}
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		_ = windows.CloseHandle(job)
		return 0, err
	}
	return job, nil
}

func activeCount(job windows.Handle) (uint32, error) {
	var info accounting
	err := windows.QueryInformationJobObject(job, windows.JobObjectBasicAccountingInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)), nil)
	return info.ActiveProcesses, err
}

func waitForEmpty(job windows.Handle, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		active, err := activeCount(job)
		if err != nil {
			return err
		}
		if active == 0 {
			return nil
		}
		time.Sleep(10 * time.Millisecond)
	}
	active, err := activeCount(job)
	if err != nil {
		return err
	}
	return fmt.Errorf("Job cleanup unverified: active processes=%d", active)
}

func waitDirect(process windows.Handle, timeout time.Duration) error {
	state, err := windows.WaitForSingleObject(process, uint32(timeout/time.Millisecond))
	if err != nil {
		return err
	}
	if state != uint32(windows.WAIT_OBJECT_0) {
		return fmt.Errorf("direct process not signaled: wait=%d", state)
	}
	return nil
}

func terminateAndReap(process windows.Handle, code uint32, timeout time.Duration) error {
	if err := windows.TerminateProcess(process, code); err != nil {
		return fmt.Errorf("terminate suspended process: %w", err)
	}
	if err := waitDirect(process, timeout); err != nil {
		return fmt.Errorf("reap suspended process: %w", err)
	}
	return nil
}

func makePipe() (windows.Handle, windows.Handle, error) {
	sa := windows.SecurityAttributes{Length: uint32(unsafe.Sizeof(windows.SecurityAttributes{})), InheritHandle: 1}
	var r, w windows.Handle
	if err := windows.CreatePipe(&r, &w, &sa, 0); err != nil {
		return 0, 0, err
	}
	if err := windows.SetHandleInformation(r, windows.HANDLE_FLAG_INHERIT, 0); err != nil {
		closeHandles(r, w)
		return 0, 0, err
	}
	if err := windows.SetHandleInformation(w, windows.HANDLE_FLAG_INHERIT, windows.HANDLE_FLAG_INHERIT); err != nil {
		closeHandles(r, w)
		return 0, 0, err
	}
	return r, w, nil
}

func openNamedPipe(name string, access uint32) (*os.File, error) {
	p, err := windows.UTF16PtrFromString(name)
	if err != nil {
		return nil, err
	}
	var h windows.Handle
	for i := 0; i < 100; i++ {
		h, err = windows.CreateFile(p, access, 0, nil, windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
		if err == nil {
			return os.NewFile(uintptr(h), name), nil
		}
		if err != windows.ERROR_PIPE_BUSY && err != windows.ERROR_FILE_NOT_FOUND {
			return nil, err
		}
		time.Sleep(10 * time.Millisecond)
	}
	return nil, fmt.Errorf("named pipe unavailable: %s: %w", name, err)
}

func startSuspended(argv []string, stdin, stdout, stderr windows.Handle) (windows.ProcessInformation, error) {
	resolved, err := exec.LookPath(argv[0])
	if err != nil {
		return windows.ProcessInformation{}, err
	}
	app, err := windows.UTF16PtrFromString(resolved)
	if err != nil {
		return windows.ProcessInformation{}, err
	}
	parts := make([]string, len(argv))
	parts[0] = quoteArg(resolved)
	for i, value := range argv[1:] {
		parts[i+1] = quoteArg(value)
	}
	cmd, err := windows.UTF16PtrFromString(strings.Join(parts, " "))
	if err != nil {
		return windows.ProcessInformation{}, err
	}
	attrs, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		return windows.ProcessInformation{}, err
	}
	defer attrs.Delete()
	handles := []windows.Handle{stdin, stdout, stderr}
	if err := attrs.Update(windows.PROC_THREAD_ATTRIBUTE_HANDLE_LIST, unsafe.Pointer(&handles[0]), uintptr(len(handles))*unsafe.Sizeof(handles[0])); err != nil {
		return windows.ProcessInformation{}, err
	}
	var si windows.StartupInfoEx
	si.StartupInfo.Cb = uint32(unsafe.Sizeof(si))
	si.StartupInfo.Flags = windows.STARTF_USESTDHANDLES
	si.StartupInfo.StdInput, si.StartupInfo.StdOutput, si.StartupInfo.StdErr = stdin, stdout, stderr
	si.ProcThreadAttributeList = attrs.List()
	var pi windows.ProcessInformation
	flags := uint32(windows.CREATE_SUSPENDED | windows.EXTENDED_STARTUPINFO_PRESENT)
	err = windows.CreateProcess(app, cmd, nil, nil, true, flags, nil, nil, &si.StartupInfo, &pi)
	return pi, err
}

func quoteArg(s string) string {
	if s != "" && !strings.ContainsAny(s, " \t\"") {
		return s
	}
	var b strings.Builder
	b.WriteByte('"')
	slashes := 0
	for _, r := range s {
		if r == '\\' {
			slashes++
			continue
		}
		if r == '"' {
			b.WriteString(strings.Repeat("\\", slashes*2+1))
			b.WriteRune(r)
			slashes = 0
			continue
		}
		b.WriteString(strings.Repeat("\\", slashes))
		slashes = 0
		b.WriteRune(r)
	}
	b.WriteString(strings.Repeat("\\", slashes*2))
	b.WriteByte('"')
	return b.String()
}

func closeHandles(handles ...windows.Handle) {
	for _, h := range handles {
		if h != 0 {
			_ = windows.CloseHandle(h)
		}
	}
}
