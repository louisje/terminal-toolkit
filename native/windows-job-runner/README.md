# Windows AMD64 process-tree runner

The Go companion runner is integrated with Toolkit's Windows AMD64 execution backend and package candidate. This is a pre-release candidate; it is not signed or released. Toolkit users do not need Go installed. POSIX execution does not use this runner.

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

## Rebuild and package input

The checked-in module source and pinned `go.mod`/`go.sum` can rebuild the runner with Go 1.27.4. To reproduce the current binary without overwriting the package candidate, build to a temporary path from this directory:

```sh
GOOS=windows GOARCH=amd64 CGO_ENABLED=1 GOAMD64=v1 GOTOOLCHAIN=local GOPROXY=off \
  go build -trimpath -buildvcs=false -ldflags='-s -w' \
  -o /tmp/tt-job-runner-rebuilt.exe .
sha256sum win32-x64/tt-job-runner.exe /tmp/tt-job-runner-rebuilt.exe
```

Both hashes must match the `sha256` in `win32-x64/runner-manifest.json`. The validated W2 candidate was 3,073,536 bytes, PE AMD64 (`0x8664`), built with Go 1.27.4 and `golang.org/x/sys v0.49.0`.

`npm prepare` runs the Toolkit build, which verifies the runner, manifest, pinned manifest digest, source hashes, SBOM and package version, then copies the prebuilt runner into `dist/native`. It does not invoke Go. A source checkout therefore needs the reviewed prebuilt input at `win32-x64/tt-job-runner.exe`; a clean checkout without that file cannot build the Windows package. Do not silently omit it or fall back to unmanaged process spawning. Ordinary Toolkit users do not install Go.

When updating the Toolkit version, update the manifest `toolkitVersion`, the manifest SHA pin in `src/runtime/windowsJobRunner.ts`, and the SBOM namespace/version data together. When runner source, dependencies or build flags change, rebuild to a temporary path, update runner and source hashes in the manifest and SBOM, then run `npm run build`, package and installed-package smoke checks. The build fails closed when these values disagree.

## Integration boundary

W2 provides the Windows AMD64 Go backend and package-bound resolution. The backend is selected only when the packaged runner passes platform, architecture, version and digest checks. Missing or incompatible runner files fail before payload execution; there is no unmanaged fallback. The source-level adapter tests cover package resolution, tampering, malformed status frames, argv/stdin, shell semantics, exit codes, cancellation and missing-runner behavior.

The complete Windows AMD64 regression passed (278 tests, 268 passed, 10 existing skips, zero failures). The exact reviewed prebuilt source input is included with its manifest and SBOM; the package remains an unsigned, unreleased candidate. Windows ARM64, macOS, formal remote CI, signing, hosted control-plane acceptance and the optional Node-API backend remain deferred.


## 2026-12-30 packaging repair

Runner packaging repaired using pinned Go 1.27.4, offline flags unchanged; two byte-identical builds SHA256 7088299708525834f60697952285aaf58122756b6a522eb63efb8860454bda82, PE AMD64, 3088384 bytes. Manifest SHA256 51dea2ba6abb858a4e59a3bfaa83f5d7c9d7e410853fc2f7ca8ed7d3e8ed08e9. Native 25 top-level PASS, adapter 8 PASS, full npm build PASS, affected direct/proxy wire 2 PASS with shell exit marker 0 (090d1bae-9bee-4e10-a44e-d866c248c867). Outer installed legacy runner still reports running; no service replacement or termination.
