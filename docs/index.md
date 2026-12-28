# Terminal Toolkit

A headless terminal emulator exposed via the Model Context Protocol (MCP), enabling AI assistants like Claude Code to interact with terminal applications programmatically.

## What is Terminal Toolkit?

Terminal Toolkit bridges the gap between AI assistants and interactive terminal applications. It provides a full PTY (pseudo-terminal) with VT100 emulation, allowing AI agents to:

- Run interactive CLI programs (vim, htop, less, etc.)
- Navigate TUI (Text User Interface) applications
- Handle programs that require real-time input
- Work with applications that use ANSI escape codes for formatting

## Key Features

- **Full Terminal Emulation**: Uses xterm.js headless for accurate VT100/ANSI terminal emulation
- **Cross-Platform PTY**: Leverages node-pty for native pseudo-terminal support on macOS, Linux, and Windows
- **MCP Protocol**: Implements the Model Context Protocol for seamless AI assistant integration
- **Simple API**: Eight intuitive tools for complete terminal control
- **Session Recording**: Record terminal sessions to asciicast v2 format for playback with asciinema
- **Configurable**: Customizable terminal dimensions, shell selection, and recording options
- **Headless Mode**: Run as a standalone MCP server without a TTY — ideal for CI, containers, and non-interactive environments
- **Sandbox Mode**: Optional security restrictions for filesystem and network access

## Quick Start

```bash
# Install dependencies
npm install

# Build
npm run build

# Run
node dist/index.js
```

Configure in Claude Code's MCP settings:

```json
{
  "mcpServers": {
    "terminal": {
      "command": "node",
      "args": ["/path/to/terminal-toolkit/dist/index.js"]
    }
  }
}
```

## Documentation

- [Installation](./installation.md) - Setup and installation instructions
- [Tools Reference](./tools.md) - Complete API documentation for all MCP tools
- [Recording](./recording.md) - Session recording to asciicast format
- [Configuration](./configuration.md) - Configuration options and customization
- [Sandbox Mode](./sandbox.md) - Security restrictions for filesystem and network
- [Examples](./examples.md) - Usage examples and common patterns
- [Architecture](./architecture.md) - Technical architecture and development guide
- [Development Workflow](./development-workflow.md) - Development documentation responsibilities, lifecycle, and handoff
- [Runtime Execution Manager](./runtime-execution-design.md)
- [Request Deadline Strategy](./request-deadline-design.md)
- [Response Timeout Warning](./response-timeout-warning.md)
- [Output Policy](./output-policy.md)
- [Conversation working memory](./working-memory.md)
- [Virtual filesystem](./vfs-design.md)
- [MCP Experiments](./mcp-experiments.md)

## How It Works

```
AI Assistant (Claude Code)
    │
    │ STDIO (JSON-RPC / MCP Protocol)
    ▼
Terminal Toolkit Server (Node.js)
    ├── MCP SDK - Protocol handling
    ├── xterm.js Headless - Terminal emulation
    └── node-pty - PTY management
            │
            ▼
        Shell Process (bash, zsh, powershell)
            │
            ▼
        Interactive Applications
```

1. The AI assistant connects to Terminal Toolkit via stdio using the MCP protocol
2. Commands are sent through MCP tools (`type`, `sendKey`, etc.)
3. Terminal Toolkit writes to a pseudo-terminal connected to a real shell
4. Output is captured by the xterm.js headless terminal emulator
5. The AI can read the terminal state via `getContent`, `getBufferInfo`, or `takeScreenshot`

## Use Cases

- **Interactive Debugging**: Run debuggers like `gdb` or `pdb` with full control
- **TUI Applications**: Navigate tools like `htop`, `lazygit`, or `mc`
- **Text Editors**: Operate `vim`, `nano`, or `emacs` programmatically
- **REPL Sessions**: Interactive sessions with `python`, `node`, `irb`, etc.
- **System Administration**: Run `top`, `tail -f`, and other monitoring tools

## Requirements

- Node.js 22.19.0 or later
- npm or yarn
- Build tools for native module compilation (node-pty)
  - macOS: Xcode Command Line Tools
  - Linux: build-essential, python3
  - Windows: windows-build-tools

## License

MIT

- [Modern MCP migration design](./modern-mcp-design.md) — planned dual-era protocol support
