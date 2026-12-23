# Preview release readiness

## Source and versions

The candidate version is stored in `release/preview-version`. The stable
package version remains independent. The Linux locked archive contains the
prebuilt bundle and the matching root lockfile. Extract into a new directory
and run `npm ci --omit=dev` with Node.js >=22.19 and the native build
prerequisites for node-pty. Preserve the previous installation for rollback.

## Preparation and publication

From a clean committed checkout, run `bash scripts/prepare-preview.sh FULL_COMMIT OUTPUT_DIR`.
The output directory must be new and outside the checkout. The provenance
record binds the commit, tree, source lock, archive lock and archive hash.
The manual Preview workflow defaults to building an Actions artifact only.
The optional draft job requires the workflow revision and source SHA to
match, an existing matching tag, and a verified archive. Configure protection
for the `preview-release` environment before enabling the draft job.
It creates a GitHub prerelease draft and does not publish npm packages.
The Stable workflow rejects prerelease tags and checks the package version.

To roll back, stop only the candidate process and point the MCP client to the
previous installation and its private socket. Validate connectivity before
resuming work. Existing background executions do not migrate between versions.

## Gates

A dirty local fixture is explicitly marked uncommitted and cannot pass the
release verifier. Rebuild from the authorized clean commit before publishing.
Sandbox Zod 3 and notification advisories remain open. Preview risk acceptance,
tag creation, pushing and publishing require separate authorization.
Production NO-GO. Windows/macOS native acceptance, signing and hosted gates
remain deferred. See NOTE.md for current evidence.

## P9 review

Build scripts export the reviewed Git commit to private staging so ignored
files cannot enter the build. Outputs are promoted only after verification.
Candidate manifests reject unexpected files and links. The manual draft job
requires the workflow revision, source and existing remote tag to agree and
uses the protected preview-release environment. Configure and verify that
environment and immutable tag rules before any release. No GitHub draft or
publication has been exercised. Local fixtures do not establish a clean
committed build; repeat the build after authorized commits.

## P12.3 isolated staging

Run `bash scripts/stage-preview.sh ARTIFACT_DIR FULL_COMMIT NEW_INSTALL_DIR`
from a checkout containing the reviewed source commit. The destination must
be new and outside the checkout. The script verifies the locked artifact,
installs dependencies offline from the npm cache and checks the version.
Node.js >=22.19 and native build prerequisites remain necessary. It does
not change the active socket, profile or service. Keep the previous
installation for rollback and authorize activation separately.

The existing 0.7.1-preview.4 clean artifact passed isolated staging.
Tunnel Client 0.0.24-preview.2 is the paired candidate; its clean build
passed in P12.4. Verify source and artifact identity through a trusted
channel. [P12.3 evidence](evidence/p12-3/SHA256SUMS) records the hosted
trace limits and staging results. Production remains NO-GO.


## P12.4 clean acceptance

Clean source exports were built from Toolkit commit
0631ca025842216dc4449a57ae179b0a5b7d2d29 and Tunnel commit
beed5fdeb896c97df180ee9edb9b7299816edd1d. Provenance and SHA-256
checks passed for 0.7.1-preview.4 and 0.0.24-preview.2 respectively.
The subsequent evidence-only commits do not change these artifact identities.

Isolated directory selection exercised Toolkit preview.3 → preview.4 → preview.3
and Tunnel preview.1 → preview.2 → preview.1. Toolkit stdio initialize and
tools/list passed on both versions. The older Toolkit archive was checked
against its historical SHA-256 manifest; clean-commit provenance was unavailable
for that baseline. Tunnel smoke checked executable versions. No production
profile, service or installation was changed.

See [P12.4 evidence](evidence/p12-4/SHA256SUMS). Publication, activation and
remaining release gates require separate authorization. Production NO-GO.


## P12.5 local readiness and deferred CI

From a checkout containing the reviewed source, run
`bash scripts/check-preview-readiness.sh ARTIFACT_DIR FULL_COMMIT`.
The command verifies the local artifact against the specified Git commit and
lock files. It does not install, publish, query GitHub or authenticate the
publisher. Use a trusted source and artifact channel. A local PASS leaves
remote CI DEFERRED and publication NO-GO.

The last observed Toolkit CI #134 had six successful Linux/Windows jobs
and four queued macOS build/test jobs for Node 22 and 24. The last observed
Tunnel release #54 skipped all seven jobs. No Build binaries run was observed
for ea54db0. Its push trigger filters changes to cmd, pkg, go.mod, go.sum and
the workflow itself; the P12.4 changes were outside those paths. A skipped
release provides no build or test acceptance. These are recorded observations,
not a fresh CI query. Do not mark deferred jobs as passed.

Local preflight passed against the P12.4 artifacts and rejected an incorrect
source SHA. See [P12.5 evidence](evidence/p12-5/SHA256SUMS). Resume remote
verification when authorized and capacity permits. Release risk decisions,
publication and service activation remain pending. Production NO-GO.

## P12.6 operational acceptance

Use the [Preview operations runbook](preview-operations.md) after local
provenance verification and staging. The isolated smoke checks passed for
the staged candidates. Real service activation and rollback remain separate
release decisions. Remote CI stays DEFERRED and Production remains NO-GO.
See [P12.6 evidence](evidence/p12-6/SHA256SUMS).
