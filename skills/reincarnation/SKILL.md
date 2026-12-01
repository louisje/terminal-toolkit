---
name: reincarnation
description: Transfer working memory between conversations on explicit user request (投胎, 重生, incarnate, reincarnate).
---

# Reincarnation

Use only on explicit user request. Discover tools/memory (incarnate and reincarnate); if unavailable, explain the limitation.

## 投胎 / Incarnate

- Before freezing, update memory:// with a concise handoff: user goals and constraints, decisions, verified progress, open tasks, next actions, relevant paths and Git baseline, pending execution IDs if any. Use existing files or create a suitable handoff file; no mandatory layout.
- Verify the handoff was written, then call incarnate({}). Return the token to the user with a new-conversation prompt: 重生 <token>.
- After freezing, do not attempt memory mutations. Repeated incarnate returns the same token.
- This is process-local, not durable. Server restart loses memory and tokens. Do not store secrets; tokens may appear in tool traces. Share only with the intended conversation.

## 重生 / Reincarnate

- Call reincarnate({token}) using the supplied token. In the original frozen conversation, obtain the token with incarnate({}) if needed and redeem it there to unfreeze.
- On success, explore memory:// with list/find/read, recover the handoff, validate the actual environment and execution status, and resume according to the user request.
- The current owner is writable; only the immediate predecessor remains read-only. No copying, merging or disk persistence. If the target already has a nonempty or shared workspace, explain the rejection rather than erase it.
- Do not assume background executions survived or were transferred. Do not automatically freeze or redeem memory without user authorization.
