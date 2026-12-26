#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd -P)"
verifier="$root/scripts/verify-package-attestation.sh"
tmp_dir="$(mktemp -d "${TMPDIR:-/tmp}/terminal-toolkit-attestation-test.XXXXXX")"
trap 'rm -rf "$tmp_dir"' EXIT

artifact_dir="$tmp_dir/artifacts"
fake_bin="$tmp_dir/bin"
bundle="$artifact_dir/fixture.bundle"
verified_json="$tmp_dir/verified.json"
install_sentinel="$tmp_dir/install.marker"
mkdir -p "$artifact_dir" "$fake_bin"

cat >"$fake_bin/gh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

[[ "${1:-}" == "attestation" && "${2:-}" == "verify" ]] || exit 91
args=" $* "

[[ "$args" == *" --bundle $FAKE_BUNDLE "* ]] || exit 92
[[ "$args" == *" --repo louisje/terminal-toolkit "* ]] || exit 93
[[ "$args" == *" --signer-workflow $FAKE_WORKFLOW "* ]] || exit 94
[[ "$args" == *" --source-ref $FAKE_SOURCE_REF "* ]] || exit 95
[[ "$args" == *" --source-digest $FAKE_SOURCE_DIGEST "* ]] || exit 96
[[ "$args" == *" --signer-digest $FAKE_SOURCE_DIGEST "* ]] || exit 97
[[ "$args" == *" --cert-oidc-issuer https://token.actions.githubusercontent.com "* ]] || exit 98
[[ "$args" == *" --predicate-type https://slsa.dev/provenance/v1 "* ]] || exit 99
[[ "$args" == *" --deny-self-hosted-runners "* ]] || exit 100
[[ "$args" == *" --format json "* ]] || exit 101

if [[ -n "${FAKE_TRUSTED_ROOT:-}" ]]; then
  [[ "$args" == *" --custom-trusted-root $FAKE_TRUSTED_ROOT "* ]] || exit 102
else
  [[ "$args" != *" --custom-trusted-root "* ]] || exit 103
fi

if [[ -n "${FAKE_GH_REJECT:-}" ]]; then
  echo "synthetic gh rejection: $FAKE_GH_REJECT" >&2
  exit 104
fi

cat "$FAKE_VERIFIED_JSON"
EOF
chmod +x "$fake_bin/gh"
# A verifier must not invoke installation or extraction commands.
for cmd in npm bun bunx tar; do
  printf '#!/usr/bin/env bash\nprintf x >"$INSTALL_SENTINEL"\nexit 98\n' >"$fake_bin/$cmd"
  chmod +x "$fake_bin/$cmd"
done
export INSTALL_SENTINEL="$install_sentinel"

profile_values() {
  case "$1" in
    preview)
      printf '%s\n' \
        "0.7.1-preview.5" \
        "refs/heads/main" \
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" \
        "louisje/terminal-toolkit/.github/workflows/preview.yml"
      ;;
    stable)
      printf '%s\n' \
        "0.7.1" \
        "refs/tags/v0.7.1" \
        "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" \
        "louisje/terminal-toolkit/.github/workflows/publish.yml"
      ;;
    *)
      echo "unknown test profile: $1" >&2
      return 1
      ;;
  esac
}

make_fixture() {
  local profile="$1"
  local mode="${2:-valid}"
  local values version source_ref source_digest workflow
  values="$(profile_values "$profile")"
  version="$(printf '%s\n' "$values" | sed -n '1p')"
  source_ref="$(printf '%s\n' "$values" | sed -n '2p')"
  source_digest="$(printf '%s\n' "$values" | sed -n '3p')"
  workflow="$(printf '%s\n' "$values" | sed -n '4p')"

  rm -rf "$artifact_dir"
  mkdir -p "$artifact_dir"
  printf 'synthetic attestation bundle\n' >"$bundle"

  python3 - "$artifact_dir" "$bundle" "$profile" "$version" \
    "$source_digest" "$mode" >"$verified_json" <<'PY'
import hashlib
import json
import pathlib
import sys

directory = pathlib.Path(sys.argv[1])
bundle = pathlib.Path(sys.argv[2])
profile, version, source_digest, mode = sys.argv[3:]

if profile == "preview":
    archive = f"terminal-toolkit-{version}-linux-locked.tar.gz"
    names = [archive, "preview-provenance.json", "SHA256SUMS"]
else:
    archive = f"terminal-toolkit-{version}.tgz"
    names = [
        archive,
        "runner-manifest.json",
        "runner-sbom.spdx.json",
        "SHA256SUMS",
    ]

payloads = {
    archive: b"synthetic raw package archive\n",
}
if profile == "preview":
    payloads["preview-provenance.json"] = (
        json.dumps(
            {
                "version": version,
                "source_commit": source_digest,
                "source_tree": "c" * 40,
                "source_lock_sha256": "d" * 64,
                "source_state": "clean-commit",
                "archive": archive,
                "archive_sha256": hashlib.sha256(payloads[archive]).hexdigest(),
            },
            sort_keys=True,
        )
        + "\n"
    ).encode()
else:
    payloads["runner-manifest.json"] = b'{"schemaVersion":1}\n'
    payloads["runner-sbom.spdx.json"] = b'{"spdxVersion":"SPDX-2.3"}\n'

anchor_names = names[:-1]
payloads["SHA256SUMS"] = "".join(
    f"{hashlib.sha256(payloads[name]).hexdigest()}  {name}\n"
    for name in anchor_names
).encode()

for name, data in payloads.items():
    (directory / name).write_bytes(data)

subjects = [
    {
        "name": name,
        "digest": {"sha256": hashlib.sha256(payloads[name]).hexdigest()},
    }
    for name in names
]
if mode == "wrong-digest":
    subjects[0]["digest"]["sha256"] = "0" * 64
elif mode == "missing-subject":
    subjects.pop()
elif mode == "extra-subject":
    subjects.append({"name": "unexpected.bin", "digest": {"sha256": "1" * 64}})
elif mode == "duplicate-subject":
    subjects.append(dict(subjects[0]))

repository_id = "1144785498"
certificate = {"sourceRepositoryIdentifier": repository_id}
if mode == "wrong-repository-id":
    certificate["sourceRepositoryIdentifier"] = "1113421659"
elif mode == "missing-repository-id":
    certificate.pop("sourceRepositoryIdentifier")
elif mode == "malformed-repository-id":
    certificate["sourceRepositoryIdentifier"] = 1144785498

result = {
    "verificationResult": {
        "signature": {"certificate": certificate},
        "statement": {
            "predicateType": "https://slsa.dev/provenance/v1",
            "subject": subjects,
        },
    }
}
text = json.dumps([result])
if mode == "duplicate-repository-id":
    item = '"sourceRepositoryIdentifier": "1144785498"'
    text = text.replace(item, item + ", " + item, 1)
elif mode == "malformed-json":
    text = "[{not-json"

sys.stdout.write(text + "\n")
PY

  FAKE_PROFILE="$profile"
  FAKE_VERSION="$version"
  FAKE_SOURCE_REF="$source_ref"
  FAKE_SOURCE_DIGEST="$source_digest"
  FAKE_WORKFLOW="$workflow"
}

run_verifier() {
  local profile="$1"
  local version="$2"
  local source_ref="$3"
  local source_digest="$4"
  local trusted_root="${5:-}"
  local reject_reason="${6:-}"
  local -a root_args=()
  [[ -z "$trusted_root" ]] || root_args+=(--trusted-root "$trusted_root")

  PATH="$fake_bin:$PATH" \
    FAKE_BUNDLE="$bundle" \
    FAKE_VERIFIED_JSON="$verified_json" \
    FAKE_SOURCE_REF="$source_ref" \
    FAKE_SOURCE_DIGEST="$source_digest" \
    FAKE_WORKFLOW="$FAKE_WORKFLOW" \
    FAKE_TRUSTED_ROOT="$trusted_root" \
    FAKE_GH_REJECT="$reject_reason" \
    "$verifier" \
      --profile "$profile" \
      --artifact-dir "$artifact_dir" \
      --bundle "$bundle" \
      --version "$version" \
      --source-ref "$source_ref" \
      --source-digest "$source_digest" \
      "${root_args[@]}"
}

assert_pass() {
  local profile="$1"
  if ! run_verifier "$profile" "$FAKE_VERSION" "$FAKE_SOURCE_REF" "$FAKE_SOURCE_DIGEST" \
    >"$tmp_dir/pass.out" 2>&1; then
    cat "$tmp_dir/pass.out" >&2
    echo "expected synthetic positive case to pass: $profile" >&2
    exit 1
  fi
}

assert_reject() {
  local profile="$1"
  local mode="$2"
  local reject_reason="${3:-}"
  local root="${4:-}"
  make_fixture "$profile" "$mode"
  if run_verifier "$profile" "$FAKE_VERSION" "$FAKE_SOURCE_REF" "$FAKE_SOURCE_DIGEST" \
    "$root" "$reject_reason" >"$tmp_dir/reject.out" 2>&1; then
    echo "expected synthetic rejection: $profile / $mode / $reject_reason" >&2
    exit 1
  fi
}

for profile in preview stable; do
  make_fixture "$profile" valid
  assert_pass "$profile"

  for mode in \
    wrong-repository-id \
    missing-repository-id \
    malformed-repository-id \
    duplicate-repository-id \
    malformed-json \
    wrong-digest \
    missing-subject \
    extra-subject \
    duplicate-subject
  do
    assert_reject "$profile" "$mode"
  done

  assert_reject "$profile" valid "simulated-wrong-workflow"
  assert_reject "$profile" valid "simulated-wrong-ref"
  assert_reject "$profile" valid "simulated-wrong-commit"
  assert_reject "$profile" valid "simulated-gh-failure"

  printf 'synthetic untrusted root\n' >"$tmp_dir/unknown-root.jsonl"
  assert_reject "$profile" valid "simulated-unknown-root" "$tmp_dir/unknown-root.jsonl"
  make_fixture "$profile" valid
  run_verifier "$profile" "$FAKE_VERSION" "$FAKE_SOURCE_REF" "$FAKE_SOURCE_DIGEST" "$tmp_dir/unknown-root.jsonl" >"$tmp_dir/root-forwarding.out" 2>&1

  if [[ "$profile" == "stable" ]]; then
    if run_verifier stable 0.7.2 refs/tags/v0.7.2 "$FAKE_SOURCE_DIGEST" \
      >"$tmp_dir/version-mismatch.out" 2>&1; then
      echo "expected stable version mismatch to fail" >&2
      exit 1
    fi
    if run_verifier stable "$FAKE_VERSION" refs/tags/v9.9.9 "$FAKE_SOURCE_DIGEST" \
      >"$tmp_dir/ref-mismatch.out" 2>&1; then
      echo "expected stable ref mismatch to fail" >&2
      exit 1
    fi
  else
    if run_verifier preview "$FAKE_VERSION" refs/heads/other "$FAKE_SOURCE_DIGEST" \
      >"$tmp_dir/ref-mismatch.out" 2>&1; then
      echo "expected preview ref mismatch to fail" >&2
      exit 1
    fi
    if run_verifier preview "$FAKE_VERSION" "$FAKE_SOURCE_REF" \
      "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" \
      >"$tmp_dir/commit-mismatch.out" 2>&1; then
      echo "expected preview source commit mismatch to fail" >&2
      exit 1
    fi
  fi
done

[[ ! -e "$install_sentinel" ]] ||
  { echo "unexpected install sentinel" >&2; exit 1; }

echo "synthetic package attestation policy tests: passed"
