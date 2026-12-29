import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import type { ExecutionOptions } from "./manager.js";

type Kind = "shell" | "node" | "python" | "cmd" | "powershell";
type Runtime = { executable: string; kind: Kind };

export function splitRuntimePath(raw: string, windows: boolean, msys: boolean): string[] {
  if (!windows) return raw.split(":");
  if (!msys || raw.includes(";")) return raw.split(";");
  const entries: string[] = [];
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== ":") continue;
    if (i === start + 1 && /^[A-Za-z]$/.test(raw[start]) && /[\\/]/.test(raw[i + 1] ?? "")) continue;
    entries.push(raw.slice(start, i));
    start = i + 1;
  }
  entries.push(raw.slice(start));
  return entries;
}

type DiscoveryHost = {
  executable: (file: string, windows: boolean) => boolean;
  verifyPowerShellAlias?: (file: string) => boolean;
  convertMsysPath: (file: string) => string | undefined;
};
const nativeHost: DiscoveryHost = {
  executable(file, windows) {
    try {
      if (!statSync(file).isFile()) return false;
      accessSync(file, windows ? constants.F_OK : constants.X_OK);
      return true;
    } catch { return false; }
  },
  verifyPowerShellAlias(file) {
    const result = spawnSync(file, ["-NoProfile", "-NonInteractive", "-Command",
      "if ($PSVersionTable.PSEdition -eq 'Core') { [Console]::Write('TT_PWSH_CORE') } else { exit 1 }"],
      { encoding: "utf8", timeout: 3000, windowsHide: true, maxBuffer: 4096 });
    return !result.error && result.status === 0 && result.stdout === "TT_PWSH_CORE";
  },
  convertMsysPath(file) {
    const converted = spawnSync("cygpath.exe", ["-w", file], { encoding: "utf8", timeout: 1000, windowsHide: true });
    return converted.status === 0 ? converted.stdout.trim() : undefined;
  },
};

export function discoverRuntimes(env = process.env, platform = process.platform, configured = env.TERMINAL_TOOLKIT_SHELL, host = nativeHost) {
  const windows = platform === "win32";
  const msys = windows && Boolean(env.MSYSTEM);
  const pathApi = windows ? path.win32 : path.posix;
  const rawPath = env.PATH ?? env.Path ?? "";
  const paths = splitRuntimePath(rawPath, windows, msys);
  const runtimes: Runtime[] = [];
  function resolve(candidate: string): string | undefined {
    let absolute = candidate;
    if (windows && msys && /^\/(?!\/)/.test(candidate)) {
      const converted = host.convertMsysPath(candidate);
      if (!converted) return;
      absolute = converted;
    }
    if (!pathApi.isAbsolute(absolute)) return;
    // A drive-relative root such as \bin is not a fully qualified Windows path.
    if (windows && !/^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(absolute)) return;
    const normalized = pathApi.normalize(absolute);
    if (windows && normalized.toLowerCase().includes(pathApi.sep + "microsoft" + pathApi.sep + "windowsapps" + pathApi.sep)) {
      const alias = env.LOCALAPPDATA && pathApi.join(env.LOCALAPPDATA, "Microsoft", "WindowsApps", "pwsh.exe");
      if (!alias || normalized.toLowerCase() !== alias.toLowerCase()) return;
      return host.verifyPowerShellAlias?.(normalized) ? normalized : undefined;
    }
    if (!host.executable(normalized, windows)) return;
    return normalized;
  }
  function find(name: string): string | undefined {
    if (pathApi.isAbsolute(name) || (windows && msys && name.startsWith("/"))) return resolve(name);
    if (name.includes("/") || name.includes("\\")) return;
    const filename = windows && !name.toLowerCase().endsWith(".exe") ? name + ".exe" : name;
    for (const dir of paths) {
      if (!dir) continue;
      const found = resolve(dir.replace(/[\\/]$/, "") + "/" + filename);
      if (found) return found;
    }
  }
  function add(executable: string | undefined, kind: Kind) {
    if (!executable) return;
    const existing = runtimes.find(r => windows ? r.executable.toLowerCase() === executable.toLowerCase() : r.executable === executable);
    if (existing) return existing.executable;
    runtimes.push({ executable, kind });
    return executable;
  }
  const explicit = configured ? find(configured) : undefined;
  const kindOf = (file: string): Kind => {
    const name = pathApi.basename(file).toLowerCase().replace(/\.exe$/, "");
    if (name === "node") return "node";
    if (name === "python") return "python";
    return name === "cmd" ? "cmd" : ["pwsh", "powershell"].includes(name) ? "powershell" : "shell";
  };
  if (explicit) add(explicit, kindOf(explicit));
  const bash = add(find("bash"), "shell");
  add(find("python"), "python");
  add(find("node"), "node");
  const pwsh = windows ? add(find("pwsh.exe") ??
    (env.ProgramFiles ? resolve(pathApi.join(env.ProgramFiles, "PowerShell", "7", "pwsh.exe")) : undefined), "powershell") : undefined;
  const legacyPowerShell = windows ? add(find("powershell.exe") ??
    (env.SystemRoot ? resolve(pathApi.join(env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")) : undefined), "powershell") : undefined;
  const powershell = pwsh ?? legacyPowerShell;
  const cmd = windows ? add(find("cmd.exe"), "cmd") : undefined;
  const defaultRuntime = configured ? explicit : windows && !msys ? powershell ?? cmd ?? bash : bash ?? powershell ?? cmd;
  return {
    info: { runtimes: runtimes.map(r => r.executable), defaultRuntime: defaultRuntime ?? null },
    launch(code: string, runtime?: string): Pick<ExecutionOptions, "command" | "args" | "input" | "shell"> {
      const selected = runtimes.find(r => r.executable === (runtime ?? defaultRuntime));
      if (!selected) throw new Error(runtime === undefined ? "No default runtime is configured; inspect systemInfo" : "Runtime is not in the executable allowlist; inspect systemInfo");
      switch (selected.kind) {
        case "node": return { command: selected.executable, args: ["-"], input: code };
        case "python": return { command: selected.executable, args: ["-u", "-"], input: code };
        case "cmd": return { command: code, shell: selected.executable };
        case "powershell": return { command: selected.executable, args: ["-NoProfile", "-NonInteractive", "-Command", code] };
        default: return { command: selected.executable, args: ["-c", code] };
      }
    },
  };
}

export type RuntimeRegistry = ReturnType<typeof discoverRuntimes>;
const registries = new WeakMap<object, RuntimeRegistry>();
export function initializeRuntimeRegistry(owner: object, configured?: string): RuntimeRegistry {
  let registry = registries.get(owner);
  if (!registry) {
    registry = discoverRuntimes(process.env, process.platform, process.env.TERMINAL_TOOLKIT_SHELL ?? configured);
    registries.set(owner, registry);
  }
  return registry;
}
