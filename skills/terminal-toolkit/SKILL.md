---
name: terminal-toolkit
description: |
  Use terminal-toolkit instead of Bash when the user's real shell matters: its cwd,
  exported environment (including PATH), aliases, and tmux state persist, while
  built-in Bash runs a fresh subprocess. Also prefer it for interactive input,
  observable or risky commands, TUI/TTY programs, or when Bash is unavailable.
---

# Terminal Toolkit: When to Use the User's Real Shell Instead of Bash

## Skill discovery at the start of a conversation

At the beginning of each conversation, discover Skills once **only if Skills discovery is available** (`--skills` may be disabled). In standard MCP, call `searchSkills()` only when that tool is exposed; in Codemode, use `search({namespace: "skills/*"})` to discover Skills (an empty result means none are available). Inspect relevant Skill metadata and read its `SKILL.md` only when needed. If Skills discovery is not exposed, skip this step and continue with ordinary tool discovery. Do not repeat the initial Skills discovery on every tool call.

For complex or long-running work, optionally read `builtin://skills/scratchpad/SKILL.md` for lightweight conversation-scoped working memory guidance.

## Default rule

Discover `read`, `write`, and `edit` under `tools/core` before choosing `execute`. Use these for direct text-file
operations and `execute` for one-shot, non-interactive commands. These avoid
unnecessary PTY interaction and return their result directly.

Use the PTY/session tools when the user's real shell matters. The five reasons below
are the main cases for switching from the stateless operators to the persistent PTY.
Core Operators are always available in both standard MCP and Codemode.

## The five reasons to switch

### 1. Environment continuity

terminal-toolkit's PTY tools drive the same session the user has been working in — their
current directory, exported environment variables, shell aliases, and tmux state
all persist across calls. The `execute` operator is a fresh, stateless subprocess using the default runtime or an explicitly allowed executable, as are typical agent-provided Bash tools. If the user just `cd`'d or `export`'d something in their own
terminal and expects the next command to pick that up, switch to terminal-toolkit even
if nothing is technically broken — staying consistent with the user's actual working
state is itself the reason.

### 2. Interactive / credential situations

Whenever a command needs a sudo password, an SSH/login prompt, or any mid-execution
human input (`npm login`, `gh pr create`, `git push` over HTTPS asking for
credentials), proactively switch to terminal-toolkit so the **human types the secret
directly into their own terminal**. Never ask the user to paste a password into
chat, and never try to work around or suppress the prompt.

### 3. Observability / transparency to the user

terminal-toolkit is a terminal the user can literally watch, live. For any sequence of
commands where visibility or trust matters — risky changes, destructive operations,
or anything the user should be able to see happening in real time rather than only
read about afterward in a summary — that's a reason to prefer it, independent of
whether the command technically requires a TTY.

### 4. TUI / TTY requirements

Programs that need a real terminal: `vim`, `less`, `htop`, `kubectl edit`, color
output, progress bars, `fzf`, `watch`, or anything that needs to be observed while
still running. For current PTY guidance, read `describeNamespace("tools/pty")` in Codemode or the relevant tool descriptions from `tools/list` in standard MCP. Normal operation does not depend on `initialize.instructions`.

### 5. Built-in Bash is unavailable

When the agent's built-in Bash tool is unavailable, disabled, or cannot execute the
required command, use terminal-toolkit as the fallback terminal instead of stopping solely
because Bash cannot be used.

## Long-running compilation, builds, and tests

For non-interactive work, prefer `execute({code})` without specifying timeout, even for long-running work. Do not shorten the foreground wait merely because execution may take a long time. Use `timeout: 0` only when explicitly requested or immediate concurrency is necessary. If execution automatically detaches and returns an `executionId`, use `waitExecution` when subsequent work depends on completion; otherwise proceed with independent work. Use `getExecution` for status or `read({path: "execution://<id>/stdout"})` (or `stderr`) for output; avoid frequent polling. `waitExecution` timing out does not cancel the job. Use `cancelExecution` to terminate its process tree and `removeExecution` to clean up finished records. The default foreground wait is 60 seconds (maximum 90); expiry detaches instead of killing the process. Detached jobs survive MCP client disconnects, but not normal owner-server shutdown; no restart recovery exists in v1.

Use PTY when interaction, TTY features, persistent shell state, or direct human-visible terminal output is needed, not merely because a build or test takes a long time. Inspect the Primary Session before using it; never interrupt occupied work.

## Core Operators

Core file operators and runtime operators are enabled by default:

- `read`: read text files directly; `offset` is a 1-indexed line number.
- `write`: overwrite a text file and create missing parent directories.
- `edit`: exact, unique, non-overlapping string replacement against the original
  file. It is not an append/prepend primitive; include surrounding text when needed
  to anchor insertion at the beginning or end.
- `execute`: run one independent, non-interactive subprocess using the default runtime (or an absolute path advertised by systemInfo) from
  terminal-toolkit's startup working directory. It waits for completion and returns
  stdout/stderr directly when completed within its foreground wait; timeout=0 or wait expiry returns an executionId for background management. It does not inherit PTY cwd,
  exports, aliases, or other state changed during the terminal session.

Prefer these operators for routine file work and one-shot non-interactive commands.

### Virtual filesystem

Core read/list/grep/find/statFile accept physical paths and `memory://`, `execution://`, `result://`, `builtin://` where supported. `memory://` is writable and conversation-scoped; other virtual providers are read-only. Discover workspace entries with list/find and use write/edit for files, mkdir for empty directories, moveFile for no-overwrite rename, and removeFile for deletion (recursive deletion is explicit and memory-only). Physical mkdir/statFile are supported; physical removeFile supports files, symlinks and empty directories, and moveFile supports regular files on the same filesystem without overwriting. Prefer host trash for recoverable physical deletion. Inspect both paths after a failed physical move. Virtual paths are not shell/Python paths. Result discovery is conversation-scoped and result:// is unavailable in Codemode. Memory is temporary and cleared by owner-server restart. Do not use the
PTY `type` → `getContent` loop merely to emulate what an operator can do directly.

## Session terminology for AI agents

Primary Session (legacy: default session) is a role, not a literal ID. When requested, omit the sessionId property entirely; never pass "primary", "default", or an empty string. Use the actual ID returned by createSession() for additional sessions. PTY is the underlying mechanism, not a synonym for Session.

## Session visibility

Only the Primary Session can be directly visible to the user, and only in interactive mode. In headless mode, the Primary Session is not directly visible either. Every additional session created by `createSession()` is a headless PTY: tools can drive its stdin and read its output, but it is never displayed directly in the user's terminal. For commands requiring a human to watch or type a password, use an available user-visible Primary Session. Do not assume an extra session lets the user respond to prompts. A headless PTY is still suitable for long-running builds and tests when only the AI needs to inspect partial output.

## PTY tool workflow

First call `getContent()` without `sessionId` to check whether the Primary Session terminal
is already in use. Reuse it only when clearly idle and available. If someone is
using it, a command/TUI is running, or availability is unclear, call
`createSession()` and pass the returned `sessionId` to subsequent terminal calls.
Do not send input or interrupt work in an occupied terminal.

Basic loop in the chosen session: `type(<command>)` → `sendKey('Enter')` → `getContent()` to read the
result. For TUI programs, use `sendKey` for navigation and `takeScreenshot` to
inspect cursor position and on-screen state.

Multi-session: omit `sessionId` to drive the Primary Session, or call
`createSession` for an isolated PTY to run parallel work (e.g. a build in one
session, diagnostics in another). The Primary Session cannot be destroyed.

Default PTY/tool list: `type`, `sendKey`, `sleep`, `getContent`, `getBufferInfo`,
`takeScreenshot`, `startRecording`, `stopRecording`, `createSession`,
`listSessions`, `destroySession`, `resize`, `getClipboard`, `setClipboard`,
`notify` (OS-level desktop notification — useful to alert the user when a
long-running command finishes while they're not watching). The Core Operators (`read`, `write`, `edit`, `list`, `grep`, `find`) and Runtime Operator `execute` are available by default. Search operators accept timeout in seconds (default 30, maximum 90; 0 disables their own timeout, not the 100-second watchdog). A search-status footer with timedOut=true and incomplete=true means partial results, even when empty; narrow the search or retry with a longer timeout. Search timeouts never detach into background execution. The five execution-management tools are also available.

## Anti-patterns

- Don't ask the user to paste a sudo/SSH password into chat — switch to
  terminal-toolkit so they type it themselves.
- Don't drive the PTY for routine, invisible one-off commands where none of the five
  reasons above apply — use the Runtime `execute` operator.
- Don't silently keep using Bash after the user has visibly changed their own shell
  state (cd, export, activating a venv) mid-session — that's the continuity case.

## Codemode (`--codemode`)

This opt-in mode exposes **only one MCP function**, `codemode`. The other Terminal
MCP operators remain available *inside* its QuickJS script as `tools.<name>(args)`;
Core Operators are always enabled; `--extra-core-operators` governs which optional tools
exist. Use `describeNamespace("tools/pty")` for PTY/session guidance; standard MCP exposes essential guidance through each tool description.

Example (`code` argument to `codemode`):

```javascript
const all = await searchTools(); // all tools, with descriptions
text(all);
const matches = await searchTools("execute", { namespace: "tools/runtime", limit: 5 });
text(matches);
text(await describeNamespace("tools/pty")); // instructions and tool descriptions
const shell = await describeTool("execute"); // enabled by default
text(shell?.inputSchema);
// Core Operators are always available:
// text(await tools.execute({ code: "git status --short" }));
```

`searchTools()` lists all currently available tools with names, namespaces, and
descriptions; pass a query to filter the results. `describeNamespace("tools/pty")`
provides namespace instructions and available tools with descriptions.
`describeTool(name)` provides the tool-specific instruction and input schema,
without repeating the description already available during discovery. Use
descriptions to discover tools and instructions to learn how to invoke them.
Only `text()`, `image()`, explicit return values and errors are returned to the
agent; do not dump large intermediate results. Use `Promise.allSettled()` for
independent calls where partial failures are acceptable. QuickJS has no direct
filesystem/network access, but injected tools retain their host permissions.
A new JavaScript execution starts for each call; terminal sessions persist.

### Codemode usage statistics

Codemode also provides `getToolStat()` as a built-in global function, alongside
`searchTools()`, `describeTool()`, and `describeNamespace()`. It is **not**
an MCP tool or a member of `tools.*`, and does not appear in `searchTools()`.

```javascript
text(await getToolStat()); // all discovery and tool execution statistics
text(await getToolStat({ category: "discovery" })); // search/describe usage
text(await getToolStat({ category: "tool" })); // actual tools.* calls
text(await getToolStat({
  category: "tool",
  namespace: "tools/core",
  sortBy: "calls",
  limit: 10
}));
```

Optional filters: `category` (`"discovery"` or `"tool"`), `namespace`
(e.g. `"tools/core"`), `sortBy` (`"calls"`, `"name"`, or
`"totalDurationMs"`), and positive integer `limit`. With no arguments,
the function returns all available statistics, sorted by call count.

The result includes `since`, `totalCalls`, and per-function `tools` entries
with call counts, success/error/cancellation counts, and timing metrics.
`discovery` additionally reports search query strings with counts and result
metrics, per-tool `describeTool()` counts, and per-namespace
`describeNamespace()` counts (`"(all)"` means no namespace argument).
Distinct search queries are bounded to 1,000 entries and 256 characters each.

Counters accumulate across Codemode executions in the current MCP server process
and reset on restart. `getToolStat()` itself is counted; the in-progress
query may appear as called but not yet successful. Tool arguments and outputs
are not stored (except the explicitly recorded discovery query strings).

The package requires Node.js >=22.19.0. The Claude Code plugin launcher is
`bootstrap.cjs`, and the bundled Worker/WASM assets belong alongside
`dist/index.js`. The MCP client may enable Codemode by passing `--codemode`
to the existing server command.

Cancellation cannot undo a completed file edit or a command's side effects.
A stopped script also does not imply that a PTY session has been terminated.

For `read()`, use positive 1-based offsets or negative offsets from EOF (e.g. -10), with an optional line limit. The read metadata reports full file size in bytes and totalLines even if content is suppressed at 16 KiB; narrow the range yourself. Timeout defaults to 30 seconds (0 disables it, maximum 90); incomplete metadata may be null.
