export const MAX_TERMINAL_COLS = 500;
export const MAX_TERMINAL_ROWS = 300;
export const MAX_TERMINAL_INPUT_BYTES = 1024 * 1024;

export function validateTerminalDimensions(cols: number, rows: number): void {
  if (!Number.isSafeInteger(cols) || !Number.isSafeInteger(rows) ||
      cols < 1 || rows < 1 || cols > MAX_TERMINAL_COLS || rows > MAX_TERMINAL_ROWS)
    throw new Error("Terminal dimensions exceed supported bounds (500x300)");
}
