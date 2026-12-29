# Windows execution ownership: selectable Job Object backends

Status: approved Go-first design (Louis, 2026-12-25 23:57 Taipei); 2026-12-26 00:11 Taipei: Go-only current delivery with future selectable backend design; addon is USER_DEFERRED (not a Production blocker). Implementation and acceptance of Go pending.

## Problem and scope

Windows `taskkill /T /F` may report success or failure while the direct child exits and descendant processes still hold the output pipe handles. Direct PID exit, taskkill exit code, and forced closure of local pipes do not attest that the process tree is empty. A controlled Python fixture reproduced this condition and stale-root taskkill did not stop the marked descendant. The original npm test result (258 PASS, 10 SKIP, 1 failed worker) and targeted failures remain evidence, not acceptance.

The first implementation and default is a prebuilt Go companion for Windows execution. It is part of the Toolkit distribution and does not require the installed user to have Go. Louis subsequently requested both Go companion and Node-API addon backends, selected by profile. Preserve the interface for future addon development; only the Go implementation and its integration/acceptance are required in this delivery. The addon is USER_DEFERRED, not PASS, and does not block Production. Both implementations must satisfy the same execution ownership contract when available. Windows AMD64 is the current qualification target. POSIX routing remains unchanged. macOS, Windows ARM64, and formal remote CI are user-deferred follow-ups and do not block this production decision; native Windows AMD64 gates and signer/trust/Hosted Control Plane are not waived.

## W1-J1: ownership before execution

- Establish a private Job Object before starting the command; enable kill-on-close, do not enable breakaway.
- Create the direct process suspended, assign it to the Job, and only then resume it. Assignment failure must terminate the still-suspended process, close handles and fail without running the user's command. Do not silently fall back to unmanaged spawn.
- The runner owns the Job and process handles. Descendants inherit the job, including when the initial process exits. Never infer ownership from an arbitrary system-wide PID search or kill a recycled root PID.
- A bounded cancellation path terminates the owned Job and independently observes active process count zero. A zero taskkill status or direct-process exit is not proof of containment. Preserve process, pipe and error observations distinctly.
- An existing enclosing Job can restrict nested assignment. Treat unavailable prerequisites, unsupported architecture and assignment errors as explicit failures.

## W1-J2/J3: control and completion

- Use a private, run-scoped control mechanism distinct from payload stdin, stdout and stderr. Preserve arbitrary bytes, including input source for Node/Python; output is data and never a control instruction. Authenticate or otherwise restrict the control endpoint to the owner endpoint. No public/listening network service.
- Bound startup, cancellation and shutdown according to existing execution/request deadlines. Parent EOF or abnormal parent termination must not leave an unowned child tree. Kill-on-close is a safety net; absent a verified empty-job completion record, do not claim cancellation success.
- Preserve exact direct exit code and output where possible. Report truncation separately. Report cancelled only after direct process termination, Job active count zero and output collectors settle; otherwise return explicit failed/unconfirmed with bounded cleanup, not indefinite cancelling.
- Real regression tests must use isolated homes, pipes and fixture process trees. Test normal output and exit, stdin, concurrent jobs, direct-parent exit while descendants hold pipes, cancellation, EOF, failed assignment before execution, runner crash, nested Job constraints, handle leaks, and bounded output. Verify no interference with neighboring synthetic jobs.
- The current Windows fallback experiments are not production acceptance and must not be merged as a successful cancellation solution.

## Opt-in status diagnostics

Set TERMINAL_TOOLKIT_RUNTIME_DIAGNOSTICS=1 in the process environment to enable the existing metadata-only runtime diagnostic stream. Windows runner terminal rejection records use the fixed event execution.windowsRunner.terminalRejected and only expose runner exit code/signal, a bounded terminal status enum (normal_exit, cancelled, failed, or unknown), terminal-complete state, and tree/direct-child/output-drain/truncation booleans. They do not include commands, working directories, payloads, stdout/stderr, environment values, or pipe names.

This diagnostic is opt-in observability. It does not relax completion checks, identify the cause of a prior status error by itself, or prove that a live incident is fixed.

## W1-J4: selectable backend design and Node-API addon (USER_DEFERRED implementation)

- Define a shared execution backend interface and a validated Toolkit profile field. Proposed values are `go-companion` (default) and `node-addon`; confirm exact field name and configuration precedence against existing schema before implementation. Do not use the Tunnel transport mode as this selector or require WinSW XML overrides.
- Verify each backend against the same ownership, process completion, cancellation and isolated fixture contract. Node-API support must be independently validated for the intended Node/Bun versions and native architecture, including load/ABI failure, package install/upgrade and artifact integrity.
- Invalid or unavailable selected backend fails explicitly before executing the payload. No silent fallback to an unmanaged child or between selected implementations. POSIX routing remains unchanged.
- Complete Go W1-J1–J3 and preserve backend selection extensibility in the current design. Defer actual Node-API implementation, loading and ABI/packaging verification to a future work item; these are not Production gates for the Go delivery. Do not advertise the deferred backend as available.

## W2: companion packaging and trust

Build the approved Windows AMD64 companion from pinned source/toolchain/dependencies using the existing reproducible candidate workflow. Include its architecture, version, digest, provenance, SBOM, and licensing. Published Toolkit installations use the matching prebuilt artifact without requiring Go; missing or mismatched runner fails clearly before starting an uncontained Windows command. Verify install/upgrade/rollback, isolation, offline operation, and both supported Node/Bun packaging paths under applicable environments. No formal release, deployment, signing key or CI action is authorized merely by this design.

## Evidence so far

A disposable Go 1.27.5 PoC using existing x/sys Windows APIs proved suspended process assignment, resume, descendant inheritance (Job count 2), TerminateJobObject, Job active count zero and direct child reaping. Tunnel Client has a Windows Job Object test helper, not a production race-free runner; its post-start assignment cannot be treated as this product acceptance. The Toolkit's controlled fallback can fail closed on missing EOF; it does not prove descendant termination. Additional PoC and product integration acceptance remain pending.

### Completion evidence warnings

A protocol-consistent normal or cancelled terminal frame with missing completion
evidence is reported as a warning, not a verified completion. Metadata includes
completionVerified=false and warning; runnerOutputIncomplete identifies missing
drain evidence or runner-reported truncation independently of outputTruncated
(the local output limit). Foreground responses preserve captured output within
the existing limits and retain nonzero exit-code errors. Background metadata
exposes the same fields. Protocol mismatches and unsolicited cancellation remain
errors. The execution.windowsRunner.terminalRejected diagnostic is emitted to
Toolkit stderr even without TERMINAL_TOOLKIT_RUNTIME_DIAGNOSTICS=1, with execution
ID and bounded completion metadata only. This does not establish that an
unverified process tree is empty; do not automatically retry commands.
