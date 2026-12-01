# Virtual filesystem and conversation workspace

## Contract

Core file operators dispatch all paths through `src/tools/vfs.ts`. The physical provider (`src/tools/physicalProvider.ts`) retains native filesystem and rg/fd implementations, including cancellation and streaming limits. Providers own storage, authorization context, lifecycle, and traversal; the router checks mutation capability and rejects unknown URI schemes rather than treating them as local paths.

| Provider | read | write/edit | list/find/grep |
| --- | --- | --- | --- |
| Physical | yes | yes | yes |
| memory:// | yes | yes | yes |
| result:// | yes | no | yes |
| execution:// | yes | no | yes |
| builtin:// | yes | no | yes |

Memory names are literal slash-separated paths, not URL-normalized hostnames. Reject dot segments, repeated separators, backslash, percent escapes, query/fragment and control characters. Maximum path length 1024 UTF-8 bytes, depth 32. Directories are explicit entries, cannot collide with files, and are created by write or mkdir. Empty directories persist until removed. Empty write clears a file without removing it. Existing scratchpad URI remains valid.

Memory uses the existing RequestContext provider/org/subject/conversation tuple; anonymous calls fail closed. Store is process-local, lazy 24-hour idle expiry (except frozen workspaces), no disk persistence. Limits: 16 KiB/file, 256 KiB content/workspace, 128 files, 256 directories, 256 workspaces; reject quota violations before changing contents. Synchronous memory edit read/validate/write has no await between those operations. Cross-call optimistic concurrency is not guaranteed. Ownership transfer and previous-reader access are defined in [working memory](working-memory.md).

Result IDs remain opaque, flat, read-only, with existing TTL/LRU and direct-ID access semantics. Root discovery (list/find/grep) is restricted to results created under the same conversation identity; anonymous results may still be read using their known ID but cannot be enumerated. Codemode retains its existing result:// prohibition. Execution retains existing background execution discovery and cross-conversation access; reads snapshot the recorded byte count and grep streams bounded output. Builtin discovery enumerates packaged skills, skips symlinks and resolves reads through the existing secure skill path resolver.

Read ranges, metadata, 16 KiB suppression, 50 KiB search cap, timeout and cancellation behavior are shared. Virtual find emits full virtual paths; list emits immediate entry names with / for directories. Virtual grep uses JavaScript regex as before, not rg's regex engine.

## Scope and validation

The second phase adds mkdir, removeFile, moveFile and statFile in tools/core. mkdir supports physical and memory paths. Memory removal/move supports directories, rejects root deletion, requires explicit recursive removal and forbids overwrite. Physical removal supports regular files, symlinks and empty directories only; prefer host trash for recoverable removal. Physical move supports regular files on the same filesystem with an existing destination parent, using link/unlink to prevent overwrite; it is not atomic as a whole, and failures after link creation require inspecting both names. Physical root, home, startup directory and their ancestors are protected. Cross-provider moves are forbidden. statFile supports all providers (size in bytes for files, null for directories; modifiedAt in epoch milliseconds or null when unavailable). Memory mutations stage map copies and commit synchronously only after validation and quota checks. The physical provider implements the shared interface. Recursive physical removal, physical directory moves and cross-filesystem moves remain intentionally unsupported. Path checks are not a security boundary against concurrent external filesystem mutations. Virtual paths are not exposed to shell or Python. The existing getToolStat is tool usage statistics, not filesystem stat. Live client deployment and cross-platform verification are separate from automated tests.
