# Windows process-tree runner (experimental source)

This is an isolated Windows AMD64 runner source spike. It is not wired into Toolkit, profile configuration, packaging, or release.

## Runner contract

The adapter generates a cryptographically random 128-bit run ID and launches the runner directly with `--run-id <32 hex chars> --parent-pid <adapter PID> -- <command> <args...>`. It must not insert a shell between adapter and runner because the runner verifies its direct parent PID. The runner derives three run-scoped endpoint names and creates all three servers itself before connecting or launching the target. The adapter only opens clients:

- `<base>-control`: adapter to runner, byte stream containing one JSON control line. EOF or `{"type":"cancel","version":1}` cancels the owned Job. Unsupported/malformed frames fail closed.
- `<base>-status`: runner to adapter, JSON Lines only. It emits `ready`, optional `phase`, then one terminal status. This is separate from command output.
- `<base>-stdin`: adapter to target, unmodified bytes. The runner passes this stream as child stdin; it does not materialize source input in a temp file.

The runner creates each server with a protected DACL granting access only to the current token user and SYSTEM, `PIPE_REJECT_REMOTE_CLIENTS`, one instance and `FILE_FLAG_FIRST_PIPE_INSTANCE`. It verifies `GetNamedPipeClientProcessId` against the declared direct parent on every channel. Startup has a five-second bound; missing, competing, or wrong-PID connections fail before target creation/resume. The adapter should wait for the status `ready` frame before treating the transport as established. Parent and runner use separate one-way control/status pipes because simultaneous read/write on a synchronous duplex Windows pipe can stall. Child stdout/stderr are data-only streams and cannot inject runner control or machine status.

After connecting the endpoints, the runner creates the Job with kill-on-close and no breakaway, creates the child with `CREATE_SUSPENDED`, assigns the child to the Job, then resumes it. `PROC_THREAD_ATTRIBUTE_HANDLE_LIST` limits inherited handles. Assignment failure terminates and reaps the still-suspended child; there is no unmanaged fallback.

Terminal statuses are `normal_exit`, `cancelled`, and `failed`. `normal_exit` carries the exact child exit code, including 125 and 130. `cancelled` is emitted only after the direct process is signaled, Job active count is zero, and both collectors settle. Control/ownership/cleanup errors fail closed. A bounded output-forwarding stall or drain timeout produces `failed` with `truncated: true`. The runner exits 0 when it returned a verified normal or cancelled status and 125 for failure. If the runner crashes, Job handle close is a containment safety net; without a terminal frame, the parent must treat the outcome as unverified.

The inherited process environment and current directory are retained. Command resolution uses `exec.LookPath` and Windows argv quoting; the runner does not rewrite command arguments.

## Windows AMD64 checks

Requires the pinned `golang.org/x/sys v0.49.0` and Go 1.27.4 toolchain:

```sh
go test ./... -count=1 -timeout=90s -v
go build -trimpath -o tt-job-runner.exe .
```

The self-contained tests build and invoke the real runner entrypoint. They cover restricted live pipe DACLs, first-instance collision, missing endpoint startup timeout, wrong peer PID rejection, arbitrary binary stdin streaming, exit codes 125/130, a spaced executable path and inherited environment/cwd, direct-parent exit while a descendant keeps both output pipes open, cancellation and Job-empty proof, malformed control, parent EOF, output backpressure, runner crash/kill-on-close, and isolation from a neighboring runner.

The earlier disposable `D:/msys64/tmp/tt-job-object-proof-a1c742/proof2.go` proof remains separate evidence for assignment rejection before Resume and marker absence; it is not rerun by this test suite.

## Integration boundary

Toolkit still needs a parent adapter that generates the run ID, launches the runner directly with its PID, opens the three runner-created private pipes, sends cancellation, streams payload bytes, consumes status independently from output, and applies the existing execution deadline. Packaging must provide a reviewed Windows AMD64 runner or build from pinned source/toolchain/dependencies. A missing or incompatible selected runner must fail before payload execution; no fallback to unmanaged spawn. W1-J3 integration and complete Toolkit regression, W2 packaging/provenance/SBOM/install acceptance, and W3 service/update isolation remain unverified. Node-API, Windows ARM64, macOS, formal remote CI, signing, and hosted control-plane acceptance remain deferred.
