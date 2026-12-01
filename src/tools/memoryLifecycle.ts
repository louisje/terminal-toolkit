import { z } from "zod";
import { requireMutationBudget } from "../runtime/deadline.js";
import { incarnateMemory, reincarnateMemory } from "./memoryStore.js";

export const memoryLifecycleDefinitions = [
  { name: "incarnate", description: "Freeze the current memory workspace and return its one-time reincarnation token. Only on explicit user request; first follow the reincarnation Skill. Memory is process-local and lost on server restart.", inputSchema: { type: "object" as const, properties: {} } },
  { name: "reincarnate", description: "Consume a reincarnation token to adopt a frozen memory workspace. The prior owner becomes read-only; older readers lose access. The source can also use its own token to unfreeze.", inputSchema: { type: "object" as const, properties: { token: { type: "string" } }, required: ["token"] } },
];
export function handleMemoryLifecycle(name: string, args: unknown, signal?: AbortSignal) {
  if (signal?.aborted) throw new Error("Tool call aborted");
  requireMutationBudget(name);
  let result: object;
  if (name === "incarnate") {
    z.object({}).strict().parse(args ?? {});
    result = { state: "frozen", token: incarnateMemory() };
  } else if (name === "reincarnate") {
    const { token } = z.object({ token: z.string().regex(/^[0-9a-f]{48}$/) }).strict().parse(args);
    reincarnateMemory(token);
    result = { state: "active" };
  } else throw new Error("Unknown memory lifecycle tool");
  return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
}
