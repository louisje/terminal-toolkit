# Modern MCP 2026-07-28 — migration design

Status: DESIGN ONLY (2026-12-28). No implementation or production authorization.
Baseline: Toolkit 839c826; Tunnel 21164ff; upstream Tunnel 3d5bdb3.

## Evidence and scope

The published [2026-07-28 specification](https://github.com/modelcontextprotocol/modelcontextprotocol/tree/main/docs/specification/2026-07-28) and [changelog](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/changelog.mdx) replace the legacy handshake with self-contained requests (SEP-2575/2567). Servers must implement server/discover; clients may omit discovery. Client capabilities and protocol version travel in request _meta, clientInfo is recommended, serverInfo belongs in result metadata. Discovery must not establish session identity or be required for subsequent requests. Legacy fallback is caller-owned: upstream Tunnel e2e/stdio_tool_e2e_call_test.go explicitly exercises discovery error, two initializes, initialized notification, list and call, with no synthesized requests or child replacement. See [upstream fixture](https://github.com/openai/tunnel-client/blob/3d5bdb3/e2e/stdio_tool_e2e_call_test.go#L100) and docs/health.md. Hosted client source is not verified.

Toolkit currently depends on @modelcontextprotocol/sdk ^1.32.0; registry reports 1.32.3 and @modelcontextprotocol/server 2.6.0 (Node >=20). Tunnel already uses Go SDK v1.7.0, whose [protocol guide](https://github.com/modelcontextprotocol/go-sdk/blob/main/docs/protocol.md) describes both lifecycles. Package existence does not prove compatibility with our low-level handlers, bundling or runtime matrix. No dependencies installed or upgraded during design.

## Proposed architecture and invariants

Prefer official SDK support with a thin protocol adapter and shared tool registry/dispatch, rather than two implementations of tools or a handwritten complete JSON-RPC stack. Evaluate dual-era support on a single STDIO endpoint first. Keep legacy initialize and fallback until explicitly retired. If SDK cannot support both on one endpoint, evaluate bounded demultiplexing or separate opt-in endpoint before choosing; do not advertise Modern until operational handlers work without handshake.

- src/server.ts and src/client.ts: direct and socket proxy use the same protocol adapter; isolate SDK-private _oninitialize and initialize experiment in legacy adapter.
- src/tools/index.ts, namespace guidance and codemode: shared catalog, invocation and error semantics; modern list catalog must not depend on previous connection metadata. Runtime details remain on-demand via systemInfo, not discovery or repeated serverInfo.
- src/requestContext.ts: derive protocol version, capabilities and identity per request; validate bounded metadata, never inherit previous clientInfo/capabilities. Preserve HMAC conversation identity, deadline, cancellation, AsyncLocalStorage and worker propagation. Missing identity must not inherit another conversation; audit memory://, execution://, PTY, result handles and reincarnation ownership. Application state may remain, but explicit scoped handles/identity must govern access, not transport lifetime. No claim of full conformance until these boundaries are audited.
- src/connectionContext.ts, src/transport/socket.ts: legacy forwarding-mode cache remains legacy-only. Modern discovery is optional, so cannot replace initialize as the mode bootstrap. Prefer evaluating a trusted local physical-generation diagnostic channel (e.g. launch-time configuration with provenance, not arbitrary user environment) or per-request namespaced hint if no reliable local channel exists. Unknown is safe default. No final choice yet; mode never authorizes. Do not cache modern request metadata across calls or infer conversation from socket/child.
- Tunnel: retain raw forwarding and caller-owned fallback; inspect self-contained routing, generation restart, health receipts, cancellation and deadlines. Do not synthesize initialize/discover or modify scheduler merely for Modern. Verify modern requests without discovery and without legacy handshake, both router modes. No upstream merge implied.

## Phased roadmap (MM0–MM7)

| Phase | Deliverable | Exit gate |
|---|---|---|
| MM0 | Pin spec/schema and SDK versions; inventory SDK private hooks, Node/Termux/Windows support, bundler, transports, tools and notifications; isolated dual-era feasibility probe | Recorded wire fixtures and SDK selection; no production change |
| MM1 | Shared protocol adapter and request context; legacy parity | Existing full suite and identity/deadline/cancellation negative tests |
| MM2 | Modern server/discover, result metadata, version/error validation, tools/list and tools/call without handshake | Official schema fixtures; no-discover first call; legacy fallback and repeated initialize; no runtime payload bloat |
| MM3 | Socket proxy, codemode, application handles and forwarding-mode diagnostic contract | Parallel unrelated requests, spoof/missing metadata, reconnect and generation restart; no cross-conversation leakage |
| MM4 | Modern catalog determinism/cache policy, guidance, progress and cancellation; review notifications/subscriptions/listen, MRTR, deprecated ping/logging/roots/sampling | No unsupported capability advertised; cache cannot leak identity or stale dynamic catalog; unsupported features explicitly deferred |
| MM5 | Tunnel integration with serialized/multiplexed and upstream compatibility | Raw wire E2E modern with/without discovery, legacy fallback, repeated IDs, child loss, no injected handshake, health receipts, deadline and race tests |
| MM6 | Build/lint/full regressions, platform matrix, real ChatGPT/Codex and other legacy client qualification | Linux/macOS/Windows/Termux evidence or explicit deferred gates; compare latency, payload size, tool visibility and guidance |
| MM7 | Opt-in preview, rollback and release documentation | User approval for enabling default or deployment; legacy fallback preserved |

MM0–MM3 are the initial useful slice; MM4–MM7 may overlap after prerequisites. HTTP headers/auth/sessionless HTTP, MRTR, subscriptions and Tasks extensions are not automatic deliverables for existing STDIO tool service; assess mandatory portions of the pinned spec before claiming support, defer optional features explicitly. Modern support must not depend on completing unrelated release work. Do not claim full compliance from discovery alone.

## Acceptance matrix and release guard

Cross product of legacy/modern, direct/proxy, standard/codemode, serialized/multiplexed, discovery/no discovery (modern), reconnect/restart, interleaved conversations. Include invalid versions/metadata, unsupported methods, duplicate RPC IDs across clients, cancellation/timeout, malformed frames, unknown forwarding mode, identity isolation and no stale capabilities. Compare tool schemas/results and cache invalidation. Preserve current tool API, runtime registry and execution behavior. Record commands, versions, raw redacted traces, exit codes and platform limitations. No live service restart, release or default switch without approval.
