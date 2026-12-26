#!/usr/bin/env bash
set -euo pipefail

die() {
  echo "verify-package-attestation.sh: $*" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Usage:
  verify-package-attestation.sh \
    --profile preview|stable \
    --artifact-dir DIR \
    --bundle FILE \
    --version VERSION \
    --source-ref REF \
    --source-digest COMMIT \
    [--trusted-root trusted_root.jsonl]

This opt-in verifier checks GitHub/Sigstore provenance and an exact artifact
subject set. It does not extract, install, execute, or modify configuration.
The trusted-root file, when supplied, must come from an independently trusted
channel; an artifact cannot establish its own trust root.
EOF
}

profile=""
artifact_dir=""
bundle=""
version=""
source_ref=""
source_digest=""
trusted_root=""

seen=" "

take_value() {
  local option="$1"
  local value="$2"
  [[ "$seen" != *" $option "* ]] || die "duplicate option: $option"
  [[ -n "$value" ]] || die "$option requires a value"
  seen+="$option "
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile)
      [[ $# -ge 2 ]] || die "--profile requires a value"
      take_value "$1" "$2"
      profile="$2"
      shift 2
      ;;
    --artifact-dir)
      [[ $# -ge 2 ]] || die "--artifact-dir requires a value"
      take_value "$1" "$2"
      artifact_dir="$2"
      shift 2
      ;;
    --bundle)
      [[ $# -ge 2 ]] || die "--bundle requires a value"
      take_value "$1" "$2"
      bundle="$2"
      shift 2
      ;;
    --version)
      [[ $# -ge 2 ]] || die "--version requires a value"
      take_value "$1" "$2"
      version="$2"
      shift 2
      ;;
    --source-ref)
      [[ $# -ge 2 ]] || die "--source-ref requires a value"
      take_value "$1" "$2"
      source_ref="$2"
      shift 2
      ;;
    --source-digest)
      [[ $# -ge 2 ]] || die "--source-digest requires a value"
      take_value "$1" "$2"
      source_digest="$2"
      shift 2
      ;;
    --trusted-root)
      [[ $# -ge 2 ]] || die "--trusted-root requires a value"
      take_value "$1" "$2"
      trusted_root="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "unknown argument: $1"
      ;;
  esac
done

[[ -n "$profile" ]] || die "--profile is required"
[[ -n "$artifact_dir" ]] || die "--artifact-dir is required"
[[ -n "$bundle" ]] || die "--bundle is required"
[[ -n "$version" ]] || die "--version is required"
[[ -n "$source_ref" ]] || die "--source-ref is required"
[[ -n "$source_digest" ]] || die "--source-digest is required"

[[ -d "$artifact_dir" && ! -L "$artifact_dir" ]] ||
  die "artifact directory must be a real directory"
[[ -f "$bundle" && ! -L "$bundle" ]] ||
  die "bundle must be a regular file"
[[ "$source_digest" =~ ^[0-9a-f]{40}$ ]] ||
  die "source digest must be a lowercase 40-character commit SHA"

repository="louisje/terminal-toolkit"
repository_id="1144785498"
issuer="https://token.actions.githubusercontent.com"
predicate_type="https://slsa.dev/provenance/v1"

case "$profile" in
  preview)
    [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+-preview\.[0-9]+$ ]] ||
      die "preview version must be X.Y.Z-preview.N"
    [[ "$source_ref" == "refs/heads/main" ]] ||
      die "preview source ref must be refs/heads/main"
    workflow="louisje/terminal-toolkit/.github/workflows/preview.yml"
    archive_name="terminal-toolkit-${version}-linux-locked.tar.gz"
    expected_kind="preview"
    ;;
  stable)
    [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
      die "stable version must be X.Y.Z"
    [[ "$source_ref" == "refs/tags/v${version}" ]] ||
      die "stable source ref must be refs/tags/v${version}"
    workflow="louisje/terminal-toolkit/.github/workflows/publish.yml"
    archive_name="terminal-toolkit-${version}.tgz"
    expected_kind="stable"
    ;;
  *)
    die "profile must be preview or stable"
    ;;
esac

[[ -d "$artifact_dir" && ! -L "$artifact_dir" ]] || die "invalid artifact directory"
artifact_dir="$(cd "$artifact_dir" && pwd -P)"
bundle="$(cd "$(dirname "$bundle")" && pwd -P)/$(basename "$bundle")"

if [[ -n "$trusted_root" ]]; then
  [[ -f "$trusted_root" && ! -L "$trusted_root" ]] ||
    die "trusted root must be a regular file"
  trusted_root="$(cd "$(dirname "$trusted_root")" && pwd -P)/$(basename "$trusted_root")"
  case "$trusted_root" in "$artifact_dir/"*) die "trusted root must be outside artifact directory";; esac
  [[ "$trusted_root" != "$bundle" ]] || die "bundle cannot be its own trusted root"
fi

command -v gh >/dev/null 2>&1 || die "gh is required"
command -v python3 >/dev/null 2>&1 || die "python3 is required"

anchor="$artifact_dir/SHA256SUMS"
[[ -f "$anchor" && ! -L "$anchor" ]] ||
  die "artifact directory is missing regular SHA256SUMS"

tmp_dir="$(mktemp -d "${TMPDIR:-/tmp}/terminal-toolkit-attestation.XXXXXX")"
trap 'rm -rf "$tmp_dir"' EXIT
verified_json="$tmp_dir/verified.json"

verify_args=(
  "$anchor"
  --bundle "$bundle"
  --repo "$repository"
  --signer-workflow "$workflow"
  --source-ref "$source_ref"
  --source-digest "$source_digest"
  --signer-digest "$source_digest"
  --cert-oidc-issuer "$issuer"
  --predicate-type "$predicate_type"
  --deny-self-hosted-runners
  --format json
)
if [[ -n "$trusted_root" ]]; then
  verify_args+=(--custom-trusted-root "$trusted_root")
fi

if ! gh attestation verify "${verify_args[@]}" >"$verified_json"; then
  die "GitHub attestation verification failed"
fi

python3 - \
  "$artifact_dir" "$bundle" "$verified_json" "$profile" "$version" \
  "$source_digest" "$repository_id" "$archive_name" "$expected_kind" <<'PY'
import hashlib
import json
import pathlib
import re
import sys

(
    artifact_dir_arg,
    bundle_arg,
    verified_path_arg,
    profile,
    version,
    source_digest,
    expected_repository_id,
    archive_name,
    expected_kind,
) = sys.argv[1:]

artifact_dir = pathlib.Path(artifact_dir_arg)
bundle = pathlib.Path(bundle_arg)
verified_path = pathlib.Path(verified_path_arg)
sha256_re = re.compile(r"^[0-9a-f]{64}$")
commit_re = re.compile(r"^[0-9a-f]{40}$")


def fail(message):
    raise SystemExit(f"verify-package-attestation.sh: {message}")


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON object key: {key}")
        result[key] = value
    return result


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def regular_bytes(path):
    if path.is_symlink() or not path.is_file():
        fail(f"expected regular file: {path.name}")
    if path.stat().st_size > 16 * 1024 * 1024:
        fail(f"metadata exceeds size limit: {path.name}")
    return path.read_bytes()


def regular_digest(path):
    if path.is_symlink() or not path.is_file():
        fail(f"expected regular archive: {path.name}")
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


try:
    verified = json.loads(
        verified_path.read_text(encoding="utf-8"),
        object_pairs_hook=unique_object,
    )
except (OSError, ValueError) as exc:
    fail(f"gh verification output is malformed: {exc}")

if not isinstance(verified, list) or len(verified) != 1:
    fail("expected exactly one verified attestation")

result = verified[0]
if not isinstance(result, dict):
    fail("verified attestation result is malformed")

verification_result = result.get("verificationResult")
if not isinstance(verification_result, dict):
    fail("verified attestation is missing verificationResult")

signature = verification_result.get("signature")
if not isinstance(signature, dict):
    fail("verified attestation is missing signature")

certificate = signature.get("certificate")
if not isinstance(certificate, dict):
    fail("verified attestation is missing certificate")

repository_id = certificate.get("sourceRepositoryIdentifier")
if (
    type(repository_id) is not str
    or not re.fullmatch(r"[0-9]+", repository_id)
):
    fail("certificate sourceRepositoryIdentifier is missing or malformed")
if repository_id != expected_repository_id:
    fail("certificate repository ID does not match selected Toolkit repository")

statement = verification_result.get("statement")
if not isinstance(statement, dict):
    fail("verified attestation is missing statement")
if statement.get("predicateType") != "https://slsa.dev/provenance/v1":
    fail("verified statement has the wrong predicate type")

subjects = statement.get("subject")
if not isinstance(subjects, list) or not subjects:
    fail("verified statement has no subjects")

if profile == "preview":
    expected_names = {
        archive_name,
        "preview-provenance.json",
        "SHA256SUMS",
    }
else:
    expected_names = {
        archive_name,
        "runner-manifest.json",
        "runner-sbom.spdx.json",
        "SHA256SUMS",
    }

bundle_resolved = bundle.resolve()
files = {}
for path in artifact_dir.iterdir():
    if path.is_symlink():
        fail(f"artifact directory contains a symlink: {path.name}")
    if not path.is_file():
        fail(f"artifact directory contains a non-file entry: {path.name}")
    if path.resolve() == bundle_resolved:
        continue
    files[path.name] = path

if set(files) != expected_names:
    missing = sorted(expected_names - set(files))
    unexpected = sorted(set(files) - expected_names)
    fail(f"artifact file set mismatch: missing={missing}, unexpected={unexpected}")

actual_subjects = {}
for subject in subjects:
    if not isinstance(subject, dict):
        fail("verified subject is malformed")
    name = subject.get("name")
    digest = subject.get("digest")
    if not isinstance(name, str) or name in actual_subjects:
        fail("verified subject name is malformed or duplicated")
    if not isinstance(digest, dict):
        fail(f"verified subject digest is malformed: {name}")
    value = digest.get("sha256")
    if type(value) is not str or not sha256_re.fullmatch(value):
        fail(f"verified subject SHA256 is malformed: {name}")
    actual_subjects[name] = value

if set(actual_subjects) != expected_names:
    missing = sorted(expected_names - set(actual_subjects))
    unexpected = sorted(set(actual_subjects) - expected_names)
    fail(f"attested subject set mismatch: missing={missing}, unexpected={unexpected}")

contents = {}
digests = {}
for name, path in files.items():
    if name == archive_name:
        digests[name] = regular_digest(path)
    else:
        data = regular_bytes(path)
        contents[name] = data
        digests[name] = sha256_bytes(data)
    if actual_subjects[name] != digests[name]:
        fail(f"attested digest differs from artifact bytes: {name}")

if profile == "preview":
    try:
        provenance = json.loads(
            contents["preview-provenance.json"].decode("utf-8"),
            object_pairs_hook=unique_object,
        )
    except (UnicodeDecodeError, ValueError) as exc:
        fail(f"Preview provenance is malformed: {exc}")
    if not isinstance(provenance, dict):
        fail("Preview provenance is not an object")
    if provenance.get("version") != version:
        fail("Preview provenance version differs from requested version")
    preview_commit = provenance.get("source_commit")
    if type(preview_commit) is not str or not commit_re.fullmatch(preview_commit):
        fail("Preview provenance source_commit is malformed")
    if preview_commit != source_digest:
        fail("Preview provenance source_commit differs from verified source digest")
    if provenance.get("source_state") != "clean-commit":
        fail("Preview provenance does not describe a clean commit")
    if provenance.get("archive") != archive_name or provenance.get("archive_sha256") != digests[archive_name]:
        fail("Preview provenance archive identity differs from verified archive")
    anchor_names = [archive_name, "preview-provenance.json"]
else:
    anchor_names = [archive_name, "runner-manifest.json", "runner-sbom.spdx.json"]

expected_anchor = "".join(
    f"{digests[name]}  {name}\n" for name in anchor_names
).encode("utf-8")
if contents["SHA256SUMS"] != expected_anchor:
    fail("SHA256SUMS does not exactly anchor the selected profile files")

# S1 verifies the attested raw archive and sidecars only. It intentionally does
# not extract or inspect package members; runner/SBOM cross-checks inside the
# npm tarball belong to a later package-integration stage.
print(f"attestation policy-binding checks passed for {profile} {version}; archive not extracted")
PY

echo "attestation and exact artifact set: passed"
