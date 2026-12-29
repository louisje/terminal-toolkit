//go:build windows

package main

import (
	"io"
	"strings"
	"testing"
	"time"
)

type gatedReader struct{ entered, release chan struct{} }

func (r gatedReader) Read([]byte) (int, error) { close(r.entered); <-r.release; return 0, io.EOF }

type gatedWriter struct{ entered, release chan struct{} }

func (w gatedWriter) Write(p []byte) (int, error) { close(w.entered); <-w.release; return len(p), nil }

func TestCollectorDrainDiagnostics(t *testing.T) {
	for _, phase := range []string{"read", "write"} {
		t.Run(phase, func(t *testing.T) {
			entered, release, finished := make(chan struct{}), make(chan struct{}), make(chan struct{})
			state := &collectorState{}
			go func() {
				defer close(finished)
				if phase == "read" {
					_, _ = (&trackedReader{src: gatedReader{entered, release}, state: state}).Read(make([]byte, 1))
				} else {
					_, _ = (&trackedWriter{dst: gatedWriter{entered, release}, state: state}).Write([]byte("private-payload"))
				}
			}()
			defer func() { close(release); <-finished }()
			select {
			case <-entered:
			case <-time.After(time.Second):
				t.Fatal("collector did not enter gate")
			}
			done := make(chan drainResult, 2)
			done <- drainResult{Stream: "stderr"}
			other := &collectorState{}
			other.begin("done")
			out, errOut, err := waitReaders(done, time.Second, time.Millisecond, &trackedWriter{state: state}, &trackedWriter{state: other})
			if out || !errOut || err == nil || !strings.Contains(err.Error(), "stdout phase="+phase) || strings.Contains(err.Error(), "private-payload") {
				t.Fatalf("unexpected diagnostic: %v %v %v", out, errOut, err)
			}
		})
	}
}

func TestCollectorProgressAndEOF(t *testing.T) {
	state := &collectorState{}
	r := &trackedReader{src: strings.NewReader("private-payload"), state: state}
	w := &trackedWriter{dst: io.Discard, state: state}
	if _, err := io.Copy(w, r); err != nil {
		t.Fatal(err)
	}
	diagnostic := state.diagnostic("stdout")
	if !strings.Contains(diagnostic, "eof=true") || strings.Contains(diagnostic, "lastProgressAgeMs=-1") || strings.Contains(diagnostic, "private-payload") {
		t.Fatal(diagnostic)
	}
}

// Simulate entry into drain after the Job monitor has returned, with a
// write already older than the unchanged threshold. No sleep ages the write.
func TestDrainLifecyclePostJobBackpressure(t *testing.T) {
	stdout := &trackedWriter{state: &collectorState{}}
	stderr := &trackedWriter{state: &collectorState{}}
	stdout.state.begin("write")
	stdout.started.Store(time.Now().Add(-outputIdleTimeout).UnixNano())
	stderr.state.begin("done")
	done := make(chan drainResult, 2)
	done <- drainResult{Stream: "stderr"}
	out, errOut, err := waitReaders(done, outputIdleTimeout, drainHardDeadline, stdout, stderr)
	if out || !errOut || err == nil || !strings.Contains(err.Error(), "output backpressure exceeded") || !strings.Contains(err.Error(), "stdout phase=write") {
		t.Fatalf("unexpected post-job result: %v %v %v", out, errOut, err)
	}
}

func TestDrainLifecycleReadEOFBlocking(t *testing.T) {
	stdout := &trackedWriter{state: &collectorState{}}
	stderr := &trackedWriter{state: &collectorState{}}
	stdout.state.begin("read")
	stderr.state.begin("done")
	done := make(chan drainResult, 2)
	done <- drainResult{Stream: "stderr"}
	out, errOut, err := waitReaders(done, time.Second, 20*time.Millisecond, stdout, stderr)
	if out || !errOut || err == nil || !strings.Contains(err.Error(), "output drain deadline exceeded") || strings.Contains(err.Error(), "output backpressure exceeded") {
		t.Fatalf("unexpected read result: %v %v %v", out, errOut, err)
	}
}

func TestDrainLifecycleIndependentStreams(t *testing.T) {
	for _, first := range []string{"stdout", "stderr"} {
		t.Run(first, func(t *testing.T) {
			stdout := &trackedWriter{state: &collectorState{}}
			stderr := &trackedWriter{state: &collectorState{}}
			done := make(chan drainResult, 2)
			second := "stderr"
			if first == "stderr" {
				second = "stdout"
			}
			done <- drainResult{Stream: first}
			done <- drainResult{Stream: second}
			out, errOut, err := waitReaders(done, outputIdleTimeout, drainHardDeadline, stdout, stderr)
			if !out || !errOut || err != nil {
				t.Fatalf("unexpected completion: %v %v %v", out, errOut, err)
			}
		})
	}
}

func TestDeadlinePolicyIndependentProgress(t *testing.T) {
	entry := time.Now()
	now := entry.Add(6 * time.Second)
	active, stalled := &collectorState{}, &collectorState{}
	active.progress = entry.Add(4 * time.Second)
	if active.idleAt(now, entry, outputIdleTimeout) || !stalled.idleAt(now, entry, outputIdleTimeout) {
		t.Fatal("independent idle policy failed")
	}
	if stalled.idleAt(entry.Add(time.Second), entry, outputIdleTimeout) {
		t.Fatal("idle before deadline")
	}
}

func TestDeadlinePolicyHardLimit(t *testing.T) {
	stdout, stderr := &trackedWriter{state: &collectorState{}}, &trackedWriter{state: &collectorState{}}
	done := make(chan drainResult, 2)
	done <- drainResult{Stream: "stderr"}
	stop, stopped := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(stopped)
		ticker := time.NewTicker(time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				stdout.state.end(1, false)
			}
		}
	}()
	defer func() { close(stop); <-stopped }()
	out, errOut, err := waitReaders(done, time.Second, 40*time.Millisecond, stdout, stderr)
	if out || !errOut || err == nil || !strings.Contains(err.Error(), "hard deadline") {
		t.Fatalf("unexpected hard limit: %v %v %v", out, errOut, err)
	}
}

func TestDeadlinePolicySlowProgress(t *testing.T) {
	stdout, stderr := &trackedWriter{state: &collectorState{}}, &trackedWriter{state: &collectorState{}}
	done := make(chan drainResult, 2)
	done <- drainResult{Stream: "stderr"}
	go func() {
		for i := 0; i < 8; i++ {
			time.Sleep(15 * time.Millisecond)
			stdout.state.end(1, false)
		}
		done <- drainResult{Stream: "stdout"}
	}()
	out, errOut, err := waitReaders(done, 100*time.Millisecond, time.Second, stdout, stderr)
	if !out || !errOut || err != nil {
		t.Fatalf("slow progress failed: %v %v %v", out, errOut, err)
	}
}

func TestDeadlinePolicyIdle(t *testing.T) {
	stdout, stderr := &trackedWriter{state: &collectorState{}}, &trackedWriter{state: &collectorState{}}
	done := make(chan drainResult, 2)
	done <- drainResult{Stream: "stderr"}
	out, errOut, err := waitReaders(done, 20*time.Millisecond, time.Second, stdout, stderr)
	if out || !errOut || err == nil || !strings.Contains(err.Error(), "idle timeout") {
		t.Fatalf("unexpected idle: %v %v %v", out, errOut, err)
	}
}

func TestCompletionLateCancellation(t *testing.T) {
	stdout, stderr := &trackedWriter{state: &collectorState{}}, &trackedWriter{state: &collectorState{}}
	done := make(chan drainResult, 2)
	cancel := make(chan error, 1)
	cancel <- nil
	cancelled := false
	done <- drainResult{Stream: "stderr"}
	start := time.Now()
	out, errOut, err := waitReadersControlled(done, outputIdleTimeout, drainHardDeadline, stdout, stderr, cancel, &cancelled)
	if out || !errOut || err == nil || !cancelled || time.Since(start) > cancellationDrainDeadline+time.Second {
		t.Fatalf("late cancel not bounded: %v %v %v %v", out, errOut, err, cancelled)
	}
}

func TestCompletionLateControlError(t *testing.T) {
	stdout, stderr := &trackedWriter{state: &collectorState{}}, &trackedWriter{state: &collectorState{}}
	done := make(chan drainResult, 2)
	cancel := make(chan error, 1)
	cancel <- io.ErrUnexpectedEOF
	cancelled := false
	out, errOut, err := waitReadersControlled(done, time.Second, 30*time.Millisecond, stdout, stderr, cancel, &cancelled)
	if out || errOut || err == nil || cancelled || !strings.Contains(err.Error(), "unexpected EOF") {
		t.Fatalf("control error lost: %v %v %v", out, errOut, err)
	}
}
