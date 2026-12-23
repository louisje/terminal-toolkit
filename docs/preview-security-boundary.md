# Preview security boundary

## Local transport

Unix sockets default to a per-user directory under the system temporary directory, owned by the user with mode 0700. Listeners create sockets with a restrictive umask and set mode 0600. Explicit paths require a safe parent directory and connections require a socket owned by the current user without group or other write permission. Regular files and symlinks are never reclaimed as stale sockets. The old shared default path is no longer used automatically. Windows named pipes retain their existing behavior and require separate native permission acceptance.

The socket grants the current OS user access to host tools. It is not an authentication boundary between processes running as that user. Conversation identifiers supplied over the socket are not independently authenticated. Do not expose or forward the socket to untrusted clients.

## Limits

- Requests are limited to 10 MiB per NDJSON frame, responses to 64 MiB. Decode UTF-8 strictly after enforcing byte limits.
- Partial request buffers and active request payloads each have a separate 32 MiB aggregate budget. At most 32 connections, 16 active requests per connection and 64 active requests overall.
- Frame rates are limited to 256/s per connection with burst 512 and 4096/s overall with burst 8192. Excess connections or frames are rejected or disconnected.
- Proxy output has a 64 MiB pending budget. Event broker messages and queues have separate smaller limits.
- Terminal dimensions are limited to 500 columns and 300 rows. A terminal write is limited to 1 MiB.

## Sandbox boundary

The CLI sandbox configuration is a local file, capped at 1 MiB, with at most 4096 entries per list and 4096 characters per entry. It is validated before constructing the runtime configuration. MCP input does not configure the Sandbox. The interactive sandbox wraps the PTY; host tools such as execute and filesystem tools are denied on a sandboxed proxy. The CLI refuses --sandbox in MCP or headless mode because those modes do not provide a sandboxed execution boundary.

Sandbox Runtime 0.0.32 retains Zod 3.25.76. The advisory GHSA-mrhx-c7xc-m3w5 concerns memory consumption when validating oversized constrained collections. The runtime exports schemas and an optional config loader, but Toolkit does not call that loader with MCP data. The upstream schema and other consumers remain vulnerable. Local configuration limits reduce exposure through the Toolkit CLI, not all possible upstream paths. No fork or dependency override is used. The two high audit entries remain open, with seven moderate entries also reported. No release risk acceptance has been granted.

## Verification

See the current P1 evidence path in NOTE.md. Native Windows and macOS permission and Sandbox acceptance, clean-source packaging, upgrade and rollback remain separate gates. Production NO-GO.

## Preview staging boundary

The staging command accepts a reviewed source commit and a locked artifact.
It checks provenance and checksums before extracting into a new directory,
then installs from the local npm cache. npm lifecycle scripts may run during
installation. Only stage artifacts and source from a trusted channel.
Checksums do not authenticate the publisher. Staging does not switch the
active service or socket. Production remains NO-GO.
