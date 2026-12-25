# Windows execution ownership: Go companion runner

Status: approved design direction (Louis, 2026-12-25 23:57 Taipei); implementation and acceptance pending.

## Problem and scope

Windows `taskkill /T /F` may report success or failure while the direct child exits and descendant processes still hold the output pipe handles. Direct PID exit, taskkill exit code, and forced closure of local pipes do not attest that the process tree is empty. A controlled Python fixture reproduced this condition and stale-root taskkill did not stop the marked descendant. The original npm test result (258 PASS, 10 SKIP, 1 failed worker) and targeted failures remain evidence, not acceptance.

The approved solution is a prebuilt Go companion for Windows execution, not a Node-API addon. It is part of the Toolkit distribution and does not require the installed user to have Go. Windows AMD64 is the current qualification target. POSIX routing remains unchanged. macOS, Windows ARM64, and formal remote CI are user-deferred follow-ups and do not block this production decision; native Windows AMD64 gates and signer/trust/Hosted Control Plane are not waived.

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

## W2: companion packaging and trust

Build the approved Windows AMD64 companion from pinned source/toolchain/dependencies using the existing reproducible candidate workflow. Include its architecture, version, digest, provenance, SBOM, and licensing. Published Toolkit installations use the matching prebuilt artifact without requiring Go; missing or mismatched runner fails clearly before starting an uncontained Windows command. Verify install/upgrade/rollback, isolation, offline operation, and both supported Node/Bun packaging paths under applicable environments. No formal release, deployment, signing key or CI action is authorized merely by this design.

## Evidence so far

A disposable Go 1.27.5 PoC using existing x/sys Windows APIs proved suspended process assignment, resume, descendant inheritance (Job count 2), TerminateJobObject, Job active count zero and direct child reaping. Tunnel Client has a Windows Job Object test helper, not a production race-free runner; its post-start assignment cannot be treated as this product acceptance. The Toolkit's controlled fallback can fail closed on missing EOF; it does not prove descendant termination. Additional PoC and product integration acceptance remain pending.
