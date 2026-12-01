# Deadline propagation

## Contract

Use the earliest absolute deadline inherited from the upstream response hint, CodeMode and tool watchdog. Preserve it across asynchronous calls and local Socket transport via RequestContext.localDeadlineAt. A child cannot extend a parent. Reserve 5 seconds once against the original upstream response deadline for transport delivery. The local hard deadline is the earliest of that reduced upstream deadline, CodeMode and tool watchdog deadlines. Reserve a further 10 seconds once against the earliest hard deadline for cooperative completion; do not subtract either reserve repeatedly at each layer. If the hard budget is exhausted, reject immediately; if only the soft budget is exhausted, return incomplete results/status or refuse new mutations. Missing upstream hints do not disable local safety limits. The warning notification remains a separate best-effort fallback.

Runtime defaults: 60 seconds, maximum 90 seconds. Filesystem defaults: 30 seconds, maximum 90 seconds. CodeMode and watchdog: 100 seconds. Runtime timeout detaches, waitExecution timeout returns status, search/read timeout returns incomplete results. Hard cancellation remains separate. Detached executions must not inherit the request lifetime. Refuse new side-effecting operations when there is no useful budget; do not claim rollback of already started mutations.

## Implementation stages

1. Shared runtime defaults and tool descriptions: implemented and targeted tests passed.
2. Shared deadline helpers and request context field: implemented; CodeMode and watchdog now derive inherited absolute deadlines, and CodeMode explicitly restores the request scope for tool callbacks. Socket serialization uses the existing context; all four MCP integration modes passed.
3. Runtime effective wait and detach/status tests: implemented and targeted tests passed.
4. Filesystem partial results and zero timeout semantics: implemented for read/list/grep/find; exhausted soft budget returns empty incomplete results without starting I/O. Explicit cancellation remains an error. Targeted tests include timeout=0 under an inherited deadline.
5. Cross-process propagation implemented and tested in four MCP modes with synthetic upstream hints. Absolute same-host hints shorten relative budgets when plausible; opt-in TERMINAL_TOOLKIT_DEADLINE_TRACE=1 emits budget decisions to stderr. Filesystem mutations and runtime spawn reject exhausted soft budgets; edit rechecks before write. Existing warning fallback retained. Real upstream delivery and clock jumps remain unverified.
6. Full regression passed: 223 tests, 221 passed, 2 skipped, 0 failed. Lint: 0 errors, 26 existing warnings. Deployed validation remains pending.

The initial helpers use epoch milliseconds for the same-host Socket contract. Clock adjustment behavior and upstream hint transit latency require explicit validation. The 10-second cooperative and 5-second transport margins are starting policies, not guarantees of delivery. CodeMode worker callbacks need explicit scope binding if AsyncLocalStorage does not survive the library boundary. No Tunnel Client protocol change is required for the initial stages.

## Acceptance

Verify nested and concurrent contexts, no deadline extension, no repeated margin, missing hints, exhausted budgets, runtime detachment surviving request cancellation, wait status without job cancellation, partial filesystem results, direct and proxy MCP with and without CodeMode, explicit cancellation and late response behavior. Validate actual upstream timeout and queueing separately from local simulated deadlines.
