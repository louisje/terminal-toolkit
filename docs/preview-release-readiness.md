# Preview release readiness

## Candidate and scope

The local candidate is 0.7.1-preview.3, a Linux installation archive with prebuilt JavaScript and a root package-lock.json. Extract into a new directory and run npm ci --omit=dev. Node.js >=22.19 and a supported native node-pty build environment are required. Keep the previous installation and switch the MCP client path back for rollback. Configure a dedicated private Unix socket for isolated verification.

The candidate is an export of the recorded HEAD plus the verified uncommitted P1 changes, with version metadata adjusted in staging. It is not a clean committed release or a published package. The Tunnel Client native ARM64 build is a compatibility artifact, not a signed release binary. No production deployment is authorized.

## Reproduction

Build the Toolkit from the verified snapshot with npm ci and npm run build, then npm pack. Use scripts/package-preview.sh with the npm tarball, its independently verified SHA-256, the matching package-lock.json, preview version and a new output directory. The script builds a Linux installation archive including the lockfile and removes the development-only prepare hook from the distribution. Use npm ci --omit=dev in the extracted root.

The archive is intended for extraction and npm ci. Installing an npm tarball as a dependency does not guarantee the same transitive dependency versions. In the local npm 10 test, the plain tarball and a shrinkwrap trial both resolved zod-to-json-schema 3.25.2 instead of the locked 3.25.1. The portable archive matched all 217 installed locked packages. Registry publication needs a separate packaging decision.

## Acceptance and gates

Linux ARM64: isolated baseline, preview and rollback MCP bootstrap and execute passed. Preview live MCP concurrency, background getExecution/cancelExecution, cancellation and reconnect passed, as did Tunnel Serialized and Multiplexed fixtures. Offline locked installs and native node-pty loading passed. Source package reproduction matched byte-for-byte.

Runtime audit remains 0 critical, 2 high and 7 moderate for the locked tree. High originates from Sandbox Zod 3; no risk acceptance has been granted. The normal npm consumer install was also audited separately and resolved a different tree. Windows/macOS native acceptance, final clean committed provenance, signing and publication remain open. Production NO-GO.

Evidence: /tmp/tunnel-mvp-p2.3q5a6f2i
