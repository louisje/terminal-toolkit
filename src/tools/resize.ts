import { MAX_TERMINAL_COLS, MAX_TERMINAL_ROWS } from "../terminal/dimensions.js";
import { z } from "zod";
import { TerminalManager } from "../terminal/index.js";
import { SESSION_ID_DESCRIPTION } from "./descriptions.js";

export const resizeSchema = z.object({
  cols: z.number().int().positive().max(MAX_TERMINAL_COLS).describe("New terminal width in columns"),
  rows: z.number().int().positive().max(MAX_TERMINAL_ROWS).describe("New terminal height in rows"),
  sessionId: z.string().optional().describe(SESSION_ID_DESCRIPTION),
});

export type ResizeArgs = z.infer<typeof resizeSchema>;

export const resizeTool = {
  name: "resize",
  description: "Resize the terminal to the specified dimensions. Affects both the virtual terminal and the underlying PTY process.",
  inputSchema: {
    type: "object" as const,
    properties: {
      cols: {
        type: "number",
        minimum: 1, maximum: MAX_TERMINAL_COLS,
        description: "New terminal width in columns",
      },
      rows: {
        type: "number",
        minimum: 1, maximum: MAX_TERMINAL_ROWS,
        description: "New terminal height in rows",
      },
      sessionId: {
        type: "string",
        description: SESSION_ID_DESCRIPTION,
      },
    },
    required: ["cols", "rows"],
  },
};

export function handleResize(
  manager: TerminalManager,
  args: unknown
): { content: Array<{ type: "text"; text: string }> } {
  const parsed = resizeSchema.parse(args);
  manager.resize(parsed.cols, parsed.rows, parsed.sessionId);

  return {
    content: [
      {
        type: "text",
        text: `Terminal resized to ${parsed.cols}x${parsed.rows}`,
      },
    ],
  };
}
