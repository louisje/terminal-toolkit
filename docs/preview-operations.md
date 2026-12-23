# Preview operations

After verifying the source and artifact, use scripts/stage-preview.sh to
install into a new directory. Keep the previous installation for rollback.
See [Preview readiness](preview-release-readiness.md) for prerequisites and
provenance checks.

Run the isolated smoke check against the staged bootstrap.

    python3 -B scripts/preview-ops-smoke.py NEW_INSTALL_DIR/package/bootstrap.cjs

The check starts a private MCP socket in a temporary directory, initializes
MCP, lists tools and executes a harmless command. It stops only its own
process. A nonzero exit indicates failure. The JSON result reports the
socket, initialization and execution checks.

For paired version switching, use the Tunnel Client's Preview operations
procedure with both staged versions. A real service and its socket remain
unchanged. Activation and service rollback require separate approval.
See [P12.6 evidence](evidence/p12-6/SHA256SUMS). Production remains NO-GO.
