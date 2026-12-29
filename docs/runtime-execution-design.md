# Runtime Execution Manager

## Contract

execute() replaces shell() and python() and uses a server-owned execution registry and file-backed stdout/stderr. Timeout means foreground wait, not process lifetime: default 60 seconds, zero immediately backgrounds after successful spawn, positive values capped at 90 seconds, negative rejected. Foreground completion preserves existing output/error format. Background response is successful and contains only executionId and guidance to getExecution()/waitExecution(). No partial output. The independent 100-second watchdog applies at the MCP entrypoint.

Agent guidance: normally omit timeout for execute(), regardless of expected duration. Let the runtime detach automatically. Reserve timeout=0 for explicit requests or necessary immediate concurrency. After detachment, prefer waitExecution() when further work depends on completion; otherwise proceed with independent work and avoid frequent polling.

## Runtime discovery and selection

The execution host initializes a runtime registry once per server. It discovers the first executable bash, python and node in PATH, plus the explicit TERMINAL_TOOLKIT_SHELL (or CLI shell override when unset). On Windows it also discovers cmd.exe and both pwsh.exe and powershell.exe independently (pwsh.exe preferred for the automatic default). The explicit shell is the default; otherwise POSIX/MSYS2 prefer Bash, native Windows prefers PowerShell, then CMD, then Bash. Python and Node.js are never automatic defaults. An invalid explicit shell leaves the default unset. MSYS2 accepts both Windows and POSIX PATH forms and converts POSIX paths with cygpath when necessary. Termux uses its inherited PATH. Only exact advertised absolute paths are accepted, not arbitrary interpreter arguments. The allowlist is not a sandbox.

Windows discovery falls back to ProgramFiles/PowerShell/7/pwsh.exe and SystemRoot/System32/WindowsPowerShell/v1.0/powershell.exe when PATH lookup fails. WindowsApps aliases remain excluded except the exact per-user LOCALAPPDATA/Microsoft/WindowsApps/pwsh.exe path. That exception requires a direct, noninteractive, no-profile Core edition probe with a three-second timeout, bounded output and exact success marker. This is a functional check, not signature or publisher attestation; the registry trusts the execution host environment and remains stable for the server lifetime. Other WindowsApps aliases remain excluded. An invalid alias falls through to the standard installation path. Windows AMD64 validation on 2026-12-30 confirmed both PowerShell 7.7.1 and Windows PowerShell 5.1 through an isolated headless MCP candidate with the packaged Job Runner, exact allowlist rejection and normal server exit. Invalid alias fallback is covered by synthetic registry fixtures, not by changing the installed Store application. The opt-in E2E fixture can be rerun on Windows with both editions installed: set TT_PWSH_E2E_ENTRY to the absolute path of an isolated built package dist/index.js (with its packaged runner assets and dependencies), then run `node --test test/powershell-runtime-e2e.test.mjs`. Without that variable the fixture skips. The registry suite is `node --import tsx --test test/runtime-registry.test.ts`. Cancellation fault injection and full-suite regression were not repeated for this change.

MCP initialization returns only the server name and version in serverInfo. Runtime discovery is available on demand through systemInfo().runtime, which exposes the execution host registry and default. Socket clients query the connected execution host through systemInfo(); initialization does not require a socket round trip. Python retains unbuffered stdin source delivery, Node.js receives source via stdin (node -), CMD uses the native shell invocation, and other shells receive their launcher arguments internally.

## Architecture

Register before spawning; retain ownership across foreground/background transition. Separate status (starting/running/completed/failed/cancelling/cancelled) from background flag. Track PID, tool, timestamps, exit code, signal, output sizes and truncation. Preserve process-tree termination and Python stdin semantics. Resolve completion only after output is flushed. Handle spawn errors, timeout/exit/cancel races, and detach the foreground abort listener atomically. A foreground abort kills the process; a detached execution survives client disconnect. Socket Server owns remote executions; standalone server owns local executions. No restart recovery or cross-server sharing in v1.

## Management and output

Runtime tools: listExecutions(status?), getExecution(executionId), waitExecution(executionId, timeout?), cancelExecution(executionId), removeExecution(executionId). Wait timeout returns status, not cancellation; remove only terminal records. No interactive stdin; use PTY for that. Use read-only execution://<id>/stdout, stderr, info.json; metadata generated from registry. Integrate read/list/find/grep and Codemode, not result://. Validate IDs and paths; never expose backing paths. Use private per-server directories under ~/.local/state/terminal-toolkit/executions (platform-compatible home path). Stream output from spawn, separate stdout/stderr, no ordering guarantee between streams. Preserve existing foreground output policy.

## Limits and cleanup

Implemented limits: 16 concurrent executions, 100 MiB per execution combined output, 1 GiB aggregate, 100 completed records, 24h retention, 60s sweep. No background runtime limit. On output cap continue draining pipes and mark truncation; evict oldest completed records first, never delete active output. Foreground records not exposed to agents can be removed after response materialization. Handle disk errors without hanging or unhandled rejection. Normal server shutdown terminates managed process trees and closes files; abnormal shutdown may leave children, do not kill arbitrary reused PIDs. On first execution, reclaim marked instance directories only when owner.json identifies a PID that returns ESRCH. Retain unknown or live owners; PID reuse may defer reclamation. No attempt to kill orphan processes from a previous instance. Restrict storage permissions. See response-timeout-warning.md for the warning protocol.

## Delivery phases and acceptance

- Phase 0: independent watchdog (commit d42859c).
- Phase 1: internal execution registry, spawn lifecycle, file-backed output, cancellation and unit tests. No public behavior change.
- Phase 2: connect shell/python, timeout zero/default/cap, preserve foreground format, detach and cancellation race tests.
- Phase 3: management tools, definitions/descriptions, direct/socket/codemode routing, reconnect and wait/cancel tests.
- Phase 4: execution:// read-only VFS, path validation, live reads, list/find/grep and Codemode tests.
- Phase 5: limits, retention, shutdown and disk failure handling; test quotas, eviction and active-record protection.
- Phase 6: full suite, platform validation, agent guidance and README; document unverified platforms.

Validation: macOS full npm test: 189 tests, 187 passed, 2 skipped, 0 failed. Remote client reconnect across Codemode and direct MCP, headless and self-hosted socket shutdown, pagination and 50 KiB grep limits are covered. Linux, Windows/MSYS2 and Termux remain unverified. Output retention is server-local and periodic, not a durable job service.

## macOS acceptance closeout (2026-11-24)

Validated commit `fa2ed74` through the deployed direct MCP/Socket environment and isolated ExecutionManager instances. All 14 planned acceptance categories passed; no functional changes were required.

| Area | Evidence |
| --- | --- |
| Background execution and timeout | timeout=0 and positive timeout detach; minimal execution ID response |
| Live output and wait | Running output readable; wait timeout does not cancel |
| Cross-conversation access | Existing execution ID and stdout accessible in a new conversation |
| Cancellation and process tree | Python parent and sleep child both absent after cancellation |
| Virtual file pagination | read offsets, list/find/grep and info.json verified |
| Virtual path protection | write/edit, traversal and unknown paths rejected |
| Failed execution | Exit code 7, separate stderr and failed status filter |
| Concurrency | 16 active jobs accepted, 17th rejected; cancellation releases slots |
| Per-execution quota | 101 MiB generated, 100 MiB retained, truncation flagged, exit 0 |
| Aggregate quota | 11 active jobs generating 100 MiB each; approximately 1023.86 MiB test output retained, truncation flagged, active jobs preserved |
| Capacity eviction | Oldest completed record reclaimed after cancellation under capacity pressure |
| Record count | Isolated manager: 102 jobs created, sweep reduces 101 retained records to 100; oldest removed |
| TTL | Isolated manager: simulated finishedAt older than 24h removed; no real-time 24h wait |
| Service lifecycle and crash cleanup | Tunnel Client restart preserves ID, output and PIDs; normal Socket Server restart terminates parent/child, invalidates old ID and removes instance directory. Isolated manager SIGKILL leaves a marked directory reclaimed on next manager's first execution; live, invalid and missing owner markers retained |

The 100-record limit is enforced by sweep, not a strict instantaneous ceiling. Aggregate capacity is reserved across streams; completed records may be reclaimed proactively to make room for another execution. Crash cleanup does not recover jobs or terminate orphan processes. Cross-platform live validation remains follow-up work. All test jobs and isolated test directories were cleaned up; no active test executions remained.

Update NOTE.md at each milestone; commit independently reviewable changes. Do not expose incomplete public features without their required management and cleanup paths. Revisit limits only with explicit design rationale. Existing watchdog, output policy and PTY behavior remain independent.

## Local execution notification experiment

An explicit trusted local adapter may bind a conversation and physical
connection generation to an execution. The manager supplies the execution ID.
No public tool argument or default server setting enables notifications.
Only detached executions publish terminal status after output collectors
and file closure settle. Each connection has a 64-notice queue including
the active send. Close fences the publisher and discards pending notices;
failures and overflow leave polling available. A replacement requires a new
publisher and receiver generation. Hosted dispatch remains disabled.

Local M6.c acceptance uses a Go MCP SDK client with a Node wire fixture and
real ExecutionManager children. It covers disconnected notification delivery,
explicit polling and generation replacement. The live TypeScript SDK server
and full TypeScript build remain deferred until pinned dependencies are
available. This experiment does not enable hosted dispatch.

M6 local conditional review retains the opt-in contract. A real Go SDK client
used the Node wire fixture; this does not validate a live TypeScript SDK server.
The full TypeScript build and live SDK acceptance remain deferred until pinned
dependencies are available. No public tool argument enables the publisher.
