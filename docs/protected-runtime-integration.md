# Protected Runtime integration

The opt-in `dist/protected.js --protected-stdio` entry serves MCP directly over stdio. It does not attach to a socket or initialize the terminal manager. Its current tool surface contains only `systemInfo`. Calls to other tools and arguments are rejected. The normal `--mcp` and interactive modes are unchanged.

## Candidate bundle

Build with `npm run build`. Assemble a separate offline directory with `runtime/node.exe`, `app/dist/protected.js` and `app/package.json` containing `{"type":"module"}`. Use an independently verified Windows Node x64 binary and reviewed build output. Do not copy a user-writable package manager, shell or interactive entry into this bundle. The protected entry is bundled with its JavaScript dependencies and uses Node built-ins.

Use `scripts/protected-toolkit-bundle.mjs inventory BUNDLE OUTPUT` to produce an inventory outside the bundle. Review the contents and independently approve the inventory SHA-256. Then run `node scripts/protected-toolkit-bundle.mjs policy BUNDLE INVENTORY SHA256 DESTINATION OUTPUT`. The destination is the canonical absolute Windows path where the exact bundle will eventually reside. Output files must not exist. The policy digest must also be independently approved and pinned in the Tunnel generation manifest.

## Trust boundary

Tunnel validates the complete file inventory, protected ACLs and ancestors, reparse points, hashes, Node entry and exact arguments, static PE imports and native addons. It removes inherited environment variables, sets System32 PATH and adds `--no-global-search-paths`. Unsupported delay imports and external ancestor node_modules are rejected. Every restart repeats admission.

The staging generator is unprivileged and cannot establish trust by itself. Review the runtime, JavaScript, build provenance and all dependencies independently. Provisioning and promotion require a separately authorized administrator using trusted tools. Do not elevate scripts from an Outland staging directory. The protected entry currently has no shell or arbitrary execution capability. Interactive execution and dynamically loaded native extensions need a separate reviewed execution contract before they can be enabled under SYSTEM. Production remains NO-GO.

## PP-A.1g standard-user entry

The separate dist/protected-user.js entry exposes the normal Toolkit tool surface after checking the supplied SID and standard integrity. The Tunnel owner independently validates the actual restricted primary token before launch. The entry check is defense in depth. Tools, PTY, file operations and native modules run with the authorized user's permissions. The legacy protected.js entry remains limited to systemInfo.

The policy-user generator requires a reviewed inventory digest, canonical destination and explicit user SID. Include the pinned Node runtime, package metadata, native job runner, node-pty and resvg packages and their Windows x64 native files. The synthetic fixture assembler is for acceptance only. Production provisioning and approval of the SID remain separate. Never elevate an Outland staging script. Production NO-GO.

## PP-A.1h SCM verification

The isolated Tunnel SCM test exercised the pinned Toolkit entry under the authorized standard user, including real tool execution, process cleanup and recovery. No production Toolkit installation or service changes were made. Production remains NO-GO.

PP-A.1i: full tools require the authorized non-elevated console token; dynamic loads are not a sandbox. Final review pending.

PP-A.1i: private staged files reject multiple hard links at read time; this is not a persistent handle lease. Privileged publishers must serialize promotion and launch; dynamic code must be independently trusted. Runtime rollback does not roll back credentials or restore externally revoked keys. These residual risks are not yet accepted.

### PP-A.1i — standard-user manual operation (2026-12-29)

User approved both programs running manually without elevation and future WinSW retirement. Preserve existing protected-runtime code and historical evidence; do not claim privileged acceptance or remove existing services. Verify actual process tokens, pipe ownership/access, profile and credential handling, and user-mode VPN connectivity if required. Existing privileged installation remains unchanged and is not approved for continued privileged deployment. No automatic startup required. Next: inspect actual launch paths and test isolated standard-user operation.

- [ ] PP-A.1i revised gate: Windows native standard-user manual launch of Tunnel Client and Terminal Toolkit; verify same-user socket access, credential isolation, cancellation/cleanup, reconnect and pinned manual rollback. WinSW retirement is planned; live removal requires separate approval. Privileged SCM, protected promotion/launch, privileged DLL/TOCTOU and restricted console-token gates are deferred to any future privileged deployment. Production NO-GO until actual user-mode acceptance and authorized cutover.

## Suspension and local recovery (2026-12-30)

Protected Runtime is suspended without a scheduled development gate. The historical gates above are not active commitments. Source, tests, generated bundles and historical evidence were verified against the local archive at ~/.local/share/tunnel-personal-closure-OhjGlV (Toolkit base 47db2e8); matching working copies were reclaimed. Archive manifest verified; no new restore/build was performed. Ordinary standard-user manual operation remains the intended scope.
