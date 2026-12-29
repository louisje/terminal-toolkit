import test from "node:test";
import assert from "node:assert/strict";
import { discoverRuntimes, splitRuntimePath, initializeRuntimeRegistry } from "../src/runtime/registry.ts";
import { handleOperatorTool } from "../src/tools/operators.ts";
import path from "node:path";

function fixture(files: string[]) {
  return {
    executable: (file: string, windows: boolean) => files.some(f => windows ? f.toLowerCase() === file.toLowerCase() : f === file),
    convertMsysPath: (file: string) => "D:/msys64" + file,
  };
}

test("PATH parsing preserves Windows drive letters and POSIX order", () => {
  assert.deepEqual(splitRuntimePath("/usr/bin:/bin", false, false), ["/usr/bin", "/bin"]);
  assert.deepEqual(splitRuntimePath("C:/one;D:/two", true, false), ["C:/one", "D:/two"]);
  assert.deepEqual(splitRuntimePath("/ucrt64/bin:/usr/bin:C:/Windows/System32:D:/tools", true, true), ["/ucrt64/bin", "/usr/bin", "C:/Windows/System32", "D:/tools"]);
  assert.deepEqual(splitRuntimePath("D:/msys64/usr/bin;C:/Windows/System32", true, true), ["D:/msys64/usr/bin", "C:/Windows/System32"]);
});

test("first executable per name, explicit shell priority, exact allowlist", async () => {
  const registry = discoverRuntimes({PATH:"/first:/second:/third", TERMINAL_TOOLKIT_SHELL:"/third/zsh"}, "linux", undefined,
    fixture(["/second/bash", "/third/bash", "/first/python", "/second/python", "/third/zsh"]));
  assert.deepEqual(registry.info, {runtimes:["/third/zsh", "/second/bash", "/first/python"], defaultRuntime:"/third/zsh"});
  assert.deepEqual(registry.launch("echo ok"), {command:"/third/zsh", args:["-c","echo ok"]});
  assert.deepEqual(registry.launch("print(1)", "/first/python"), {command:"/first/python", args:["-u","-"], input:"print(1)"});
  for (const runtime of ["bash", "/third/bash", "/second/bash -c", "/second/../second/bash", ""]) {
    await assert.rejects(handleOperatorTool("execute", {code:"echo forbidden",runtime}, registry), /allowlist/);
  }
});

test("POSIX and Termux default to bash; no implicit Python or invalid configured fallback", () => {
  for (const platform of ["linux","darwin","android"] as const) {
    const env = {PATH:"/prefix/bin:/bin", PREFIX:"/prefix"};
    const host = fixture(["/prefix/bin/bash","/prefix/bin/python","/bin/bash"]);
    assert.equal(discoverRuntimes(env,platform,undefined,host).info.defaultRuntime,"/prefix/bin/bash");
    const invalid = discoverRuntimes(env,platform,"/missing",host);
    assert.equal(invalid.info.defaultRuntime,null);
    assert.throws(() => invalid.launch("echo ok"), /No default/);
    assert.equal(discoverRuntimes(env,platform,undefined,fixture(["/prefix/bin/python"])).info.defaultRuntime,null);
  }
});

test("Windows PowerShell preference, CMD fallback, and exact executable strategies", () => {
  const w = (file:string) => path.win32.normalize(file);
  const files = ["C:/one/bash.exe","C:/two/bash.exe","C:/one/python.exe","C:/one/powershell.exe","C:/two/pwsh.exe","C:/two/cmd.exe"].map(w);
  const env = {Path:"C:/one;C:/two"};
  const registry = discoverRuntimes(env,"win32",undefined,fixture(files));
  assert.deepEqual(registry.info.runtimes,["C:/one/bash.exe","C:/one/python.exe","C:/two/pwsh.exe","C:/one/powershell.exe","C:/two/cmd.exe"].map(w));
  assert.equal(registry.info.defaultRuntime,w("C:/two/pwsh.exe"));
  assert.deepEqual(registry.launch("Write-Output 1"), {command:w("C:/two/pwsh.exe"),args:["-NoProfile","-NonInteractive","-Command","Write-Output 1"]});
  assert.equal(discoverRuntimes(env,"win32",undefined,fixture(files.filter(f=>!f.endsWith("pwsh.exe")))).info.defaultRuntime,w("C:/one/powershell.exe"));
  assert.equal(discoverRuntimes(env,"win32",undefined,fixture(files.filter(f=>!/powershell|pwsh/.test(f)))).info.defaultRuntime,w("C:/two/cmd.exe"));
  const explicit = discoverRuntimes(env,"win32",w("C:/one/powershell.exe"),fixture(files));
  assert.equal(explicit.info.defaultRuntime,w("C:/one/powershell.exe"));
  assert.ok(explicit.info.runtimes.includes(w("C:/two/pwsh.exe")));
});

test("MSYS2 native and POSIX PATH variants discover the same runtimes", () => {
  const files = ["D:/msys64/usr/bin/bash.exe","D:/msys64/ucrt64/bin/python.exe","D:/msys64/ucrt64/bin/node.exe","C:/Windows/System32/cmd.exe","C:/WindowsApps/python.exe","C:/Users/a/AppData/Local/Microsoft/WindowsApps/python.exe"].map(path.win32.normalize);
  const host = fixture(files);
  const a = discoverRuntimes({MSYSTEM:"UCRT64",PATH:"/ucrt64/bin:/usr/bin:C:/Windows/System32"},"win32",undefined,host);
  const b = discoverRuntimes({MSYSTEM:"UCRT64",PATH:"D:/msys64/ucrt64/bin;D:/msys64/usr/bin;C:/Windows/System32"},"win32",undefined,host);
  assert.deepEqual(a.info,b.info);
  assert.equal(a.info.defaultRuntime,path.win32.normalize("D:/msys64/usr/bin/bash.exe"));
  assert.ok(a.info.runtimes.includes(path.win32.normalize("D:/msys64/ucrt64/bin/python.exe")));
  const alias = discoverRuntimes({PATH:"C:/Users/a/AppData/Local/Microsoft/WindowsApps"},"win32",undefined,host);
  assert.deepEqual(alias.info.runtimes,[]);
});

test("registry remains stable for a server owner", () => {
  const owner = {};
  const first = initializeRuntimeRegistry(owner);
  assert.equal(initializeRuntimeRegistry(owner,"/missing"),first);
  assert.notEqual(initializeRuntimeRegistry({}),first);
});

test("Node.js discovery respects PATH, platform and exact allowlist", () => {
  for (const platform of ["linux", "darwin", "android", "win32"] as const) {
    const win = platform === "win32";
    const first = win ? "C:/first" : "/first";
    const second = win ? "D:/second" : "/second";
    const normalize = win ? path.win32.normalize : path.posix.normalize;
    const node = normalize(first + (win ? "/node.exe" : "/node"));
    const other = normalize(second + (win ? "/node.exe" : "/node"));
    const registry = discoverRuntimes({PATH: first + (win ? ";" : ":") + second}, platform, undefined, fixture([node, other]));
    assert.deepEqual(registry.info, {runtimes: [node], defaultRuntime: null});
    assert.deepEqual(registry.launch("console.log(1)", node), {command: node, args: ["-"], input: "console.log(1)"});
    assert.throws(() => registry.launch("1", other), /allowlist/);
    assert.throws(() => registry.launch("1", "node"), /allowlist/);
  }
});

test("only verified per-user pwsh alias is admitted; standard paths fall back", () => {
  const w = path.win32.normalize;
  const local = "C:/Users/a/AppData/Local";
  const dir = local + "/Microsoft/WindowsApps";
  const alias = w(dir + "/pwsh.exe");
  const native = w("C:/Program Files/PowerShell/7/pwsh.exe");
  const legacy = w("C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe");
  const env = {PATH:dir, LOCALAPPDATA:local, ProgramFiles:"C:/Program Files", SystemRoot:"C:/Windows"};
  const host = fixture([native, legacy, alias, w(dir + "/python.exe")]);
  const valid = discoverRuntimes(env,"win32",undefined,{...host,verifyPowerShellAlias: file => file === alias});
  assert.deepEqual(valid.info.runtimes,[alias,legacy]);
  assert.equal(valid.info.defaultRuntime,alias);
  assert.throws(() => valid.launch("1","pwsh.exe"),/allowlist/);
  const invalid = discoverRuntimes(env,"win32",undefined,{...host,verifyPowerShellAlias: () => false});
  assert.deepEqual(invalid.info.runtimes,[native,legacy]);
  assert.equal(invalid.info.defaultRuntime,native);
  const foreign = discoverRuntimes({...env,LOCALAPPDATA:"C:/Other"},"win32",undefined,{...host,verifyPowerShellAlias: () => true});
  assert.deepEqual(foreign.info.runtimes,[native,legacy]);
});
