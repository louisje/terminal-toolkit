---
name: scratchpad
description: Use conversation-scoped working memory to maintain goals, focus, useful facts, hypotheses and next actions during complex or long-running work.
---

# Working memory

Use `memory://scratchpad.md` with read, write and edit as a lightweight external working memory, not a second project management system.

- When work becomes complex, record the goal, current focus and next action. Use a short nested TODO list or a separate `memory://todo.txt` in Todo.txt format (one task per line). Discover the installed runtime's capabilities first; on older versions use a section in `scratchpad.md`.
- Use `memory://` as a conversation-scoped workspace: create files and nested directories with write, discover them using list/find, and search with grep. When available, mkdir creates empty directories, statFile inspects metadata, moveFile renames entries without overwrite, and removeFile removes entries (recursive deletion requires explicit opt-in). Never pass virtual URIs to shell or Python.
- Keep the workspace bounded: 16 KiB per file, 256 KiB content, 128 files and 256 directories per conversation in the current runtime. Split notes by topic when useful, not on every tool call.
- Keep only useful facts, decisions, unresolved questions and concise reasoning summaries. Distinguish evidence from hypotheses.
- When temporarily investigating a side issue, preserve the parent focus so you can return to it.
- Revisit the scratchpad when resuming work, changing direction, or losing context. Update it at meaningful checkpoints, not every tool call.
- Revise or discard stale information; compress resolved investigations into conclusions. Keep it short enough to read in one call.
- The format is flexible Markdown. Do not duplicate durable project documentation; transfer durable decisions to the appropriate project files.
- If the scratchpad is missing, create it when useful. If conversation identity is unavailable, continue without it; never use a shared file as an automatic fallback.
- Memory is temporary and may expire or disappear on restart. Do not store credentials or rely on it for durable handoff. For explicit cross-conversation transfer, discover the reincarnation Skill.

- When useful, inspect current-conversation tool usage with `getToolStat({scope: "conversation"})` to identify repeated calls or inefficient exploration. Do not poll it routinely.
