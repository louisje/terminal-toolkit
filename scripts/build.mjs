#!/usr/bin/env node
// Bundles src/index.ts (and its entry points) into a single self-contained
// dist/index.js using esbuild, so the compiled output works even when
// installed via a plain `git clone` with no `npm install` step (e.g. the
// Claude/VS Code agent-plugins mechanism).
//
// Native modules (node-pty, @resvg/resvg-js) cannot be bundled into a
// single JS file because they ship platform-specific .node binaries, so
// they remain external and must exist in node_modules at runtime.

import { build } from "esbuild";
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, readFile } from "fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const require = createRequire(import.meta.url);

const external = [
  // Native / platform-specific — cannot be bundled.
  "node-pty",
  "@resvg/resvg-js",
];

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external,
  banner: {
    js: "import { createRequire as __createRequire } from 'module';\nimport { fileURLToPath as __fileURLToPath } from 'url';\nimport { dirname as __dirname_fn } from 'path';\nconst require = __createRequire(import.meta.url);\nconst __filename = __fileURLToPath(import.meta.url);\nconst __dirname = __dirname_fn(__filename);",
  },
  sourcemap: true,
  logLevel: "info",
});

// bootstrap.cjs loads this entry directly, before native dependency checks.
await build({
  entryPoints: ["src/diagnose.ts"],
  outfile: "dist/diagnose.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  logLevel: "silent",
});

await build({
  entryPoints: ["src/utils/shutdown.ts"],
  outfile: "dist/utils/shutdown.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  logLevel: "silent",
});

await build({ entryPoints: ["src/codemode-worker.ts"], outfile: "dist/codemode-worker.js", bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "silent" });
const wasmPath = join(dirname(require.resolve("quickjs-wasi/package.json")), "quickjs.wasm");
await copyFile(wasmPath, "dist/quickjs.wasm");
await chmod("dist/index.js", 0o755);

// Copy the reviewed Windows AMD64 companion runner into the package output.
// The source manifest pins the binary and Go source inputs; runtime code also
// pins the manifest digest before it will spawn the executable.
const runnerSourceRoot = "native/windows-job-runner";
const runnerSourceDir = join(runnerSourceRoot, "win32-x64");
const runnerManifestBytes = await readFile(join(runnerSourceDir, "runner-manifest.json"));
const runnerManifest = JSON.parse(runnerManifestBytes.toString("utf8"));
const packageInfo = JSON.parse(await readFile("package.json", "utf8"));
const sha256 = value => createHash("sha256").update(value).digest("hex");
const runnerBytes = await readFile(join(runnerSourceDir, "tt-job-runner.exe"));
const sourceFiles = {
  "main_windows.go": join(runnerSourceRoot, "main_windows.go"),
  "main_windows_test.go": join(runnerSourceRoot, "main_windows_test.go"),
  "go.mod": join(runnerSourceRoot, "go.mod"),
  "go.sum": join(runnerSourceRoot, "go.sum"),
};
if (runnerManifest.schemaVersion !== 1 || runnerManifest.platform !== "win32" ||
    runnerManifest.arch !== "x64" || runnerManifest.runnerVersion !== "1.0.0" ||
    runnerManifest.protocolVersion !== 1 || runnerManifest.toolkitVersion !== packageInfo.version ||
    runnerManifest.goVersion !== "go1.27.4" || runnerManifest.build?.environment?.GOOS !== "windows" ||
    runnerManifest.build?.environment?.GOARCH !== "amd64" || runnerManifest.build?.environment?.CGO_ENABLED !== "1" ||
    runnerManifest.build?.environment?.GOAMD64 !== "v1" || runnerManifest.build?.environment?.GOTOOLCHAIN !== "local" ||
    runnerManifest.build?.environment?.GOPROXY !== "off" || runnerManifest.file !== "tt-job-runner.exe" ||
    runnerManifest.sha256 !== sha256(runnerBytes)) {
  throw new Error("Windows Job Object runner package manifest is incompatible or its binary hash does not match");
}
for (const [name, file] of Object.entries(sourceFiles)) {
  if (runnerManifest.sourceFiles?.[name] !== sha256(await readFile(file))) {
    throw new Error(`Windows Job Object runner source hash mismatch: ${name}`);
  }
}
const runnerSbomPath = join(runnerSourceRoot, "runner-sbom.spdx.json");
const runnerSbom = JSON.parse(await readFile(runnerSbomPath, "utf8"));
const runnerSbomPackage = runnerSbom.packages?.find(pkg => pkg.name === "tt-job-runner.exe");
const dependencyVersion = runnerManifest.build.dependency.split("@").at(-1);
const dependencySbomPackage = runnerSbom.packages?.find(pkg => pkg.name === "golang.org/x/sys");
const toolchainSbomPackage = runnerSbom.packages?.find(pkg => pkg.name === "Go Toolchain");
const expectedSbomNamespace = `https://github.com/louisje/terminal-toolkit/spdx/windows-job-runner/${runnerManifest.runnerVersion}/${packageInfo.version}/win32-x64`;
if (runnerSbom.documentNamespace !== expectedSbomNamespace ||
    runnerSbomPackage?.versionInfo !== runnerManifest.runnerVersion ||
    !runnerSbomPackage.checksums?.some(checksum => checksum.algorithm === "SHA256" && checksum.checksumValue === runnerManifest.sha256) ||
    dependencySbomPackage?.versionInfo !== dependencyVersion ||
    toolchainSbomPackage?.versionInfo !== `${runnerManifest.goVersion} windows/amd64`) {
  throw new Error("Windows Job Object runner SBOM metadata or checksums do not match the package manifest");
}
for (const [name, file] of Object.entries(sourceFiles)) {
  const sourceHash = runnerManifest.sourceFiles[name];
  const sbomFile = runnerSbom.files?.find(candidate => candidate.fileName === `${runnerSourceRoot}/${name}`);
  if (!sbomFile?.checksums?.some(checksum => checksum.algorithm === "SHA256" && checksum.checksumValue === sourceHash)) {
    throw new Error(`Windows Job Object runner SBOM source hash mismatch: ${name}`);
  }
}
const runnerOutputDir = join("dist", "native", "windows-job-runner", "win32-x64");
await mkdir(runnerOutputDir, { recursive: true });
await copyFile(join(runnerSourceDir, "tt-job-runner.exe"), join(runnerOutputDir, "tt-job-runner.exe"));
await copyFile(join(runnerSourceDir, "runner-manifest.json"), join(runnerOutputDir, "runner-manifest.json"));
await copyFile(runnerSbomPath, join("dist", "native", "windows-job-runner", "runner-sbom.spdx.json"));
