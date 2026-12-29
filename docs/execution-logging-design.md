# EN — Execution Lifecycle Logging

Scope: personal use, standard MCP logging, local Tunnel Client consumption only.
Preserve serialized request admission and existing M6 custom notification contract.

- EN-0: source review complete. Existing M6 publisher/receiver are experimental; serialized production reads are request-driven.
- EN-1: Toolkit logging capability, explicit logging/setLevel opt-in, connection-local bounded publisher, lifecycle snapshots and originating socket delivery. No command, output or environment data. Error severity for failed, info otherwise. No replay after socket replacement. Polling remains authoritative.
- EN-2: exclusive persistent physical reader while retaining serialized request admission; preserve response IDs, initialization, deadline retirement and generation fencing. Negotiate logging locally without leaking internal response IDs.
- EN-3: consume logging notifications locally before forwarding, validate and bound payload, reuse asynchronous logger; do not forward to upstream MCP client.
- EN-4: isolated integration acceptance: idle completion, concurrent read/write, reconnect, blocked sink, old peers, cancellation and output finalization. No public release or production restart in scope.

EN-1 uses an independent standard logging queue so the M6 terminal-only contract stays unchanged. Explicit setLevel enables future executions; no retrospective replay. Socket requests carry an internal opt-in bit; notifications go only to the originating socket. Older socket peers ignore the added field. The direct SDK adapter and socket-origin path have local specialist tests; direct and proxy-to-MCP wire tests both passed. The outer legacy Windows runner did not exit at observation time; exit code remains unverified. The initial full package build was blocked by source manifest mismatch: a1ca455 changed main_windows.go and main_windows_test.go, while the manifest hashes match 080e655 exactly. The subsequent verified rebuild resolved the mismatch without bypassing integrity checks. EN-2 was not started at the time of EN-1 acceptance.


## 2026-12-30 packaging repair

Runner packaging repaired using pinned Go 1.27.4, offline flags unchanged; two byte-identical builds SHA256 7088299708525834f60697952285aaf58122756b6a522eb63efb8860454bda82, PE AMD64, 3088384 bytes. Manifest SHA256 51dea2ba6abb858a4e59a3bfaa83f5d7c9d7e410853fc2f7ca8ed7d3e8ed08e9. Native 25 top-level PASS, adapter 8 PASS, full npm build PASS, affected direct/proxy wire 2 PASS with shell exit marker 0 (090d1bae-9bee-4e10-a44e-d866c248c867). Outer installed legacy runner still reports running; no service replacement or termination.

EN-1 acceptance: 3 specialist + 6 M6 + 2 wire tests passed; typecheck and full build passed, lint 0 errors / 29 warnings. EN-1 closed at source/package scope; legacy installed runner exit remains an accepted environment limitation. EN-2–EN-4 were planned at that stage.

## Final cross-project closure

EN-0 through EN-4 completed within Windows AMD64 personal-use candidate scope. Tunnel Client persistent reader and local logging were committed as b6d68b7 and 549c6ee. Real Toolkit transport, four Fx harness mode cases and M6/reader/logging race x3 passed. See Tunnel Client docs/execution-logging-integration-acceptance.md for final evidence and limits. No public release or live deployment qualification. Historical installed runner exit limitation remains.
