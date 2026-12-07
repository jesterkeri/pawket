#!/usr/bin/env bash
# Adversary round 9 against programs/pockets/deploy-devnet.sh. Same harness as deploy_script_r8.sh (no network:
# a scratch copy of the repo, a shim `solana` that records every call, a stub `cargo-build-sbf`), but the shim
# also keeps the file handed to `program deploy`, and the stub writes where `--sbf-out-dir` says. Run:
#   bash programs/pockets/tests/deploy_script_r9.sh
# Rounds 7 and 8 only ever ran the upgrade path with no argument and the first-deploy path with the program
# on-chain unknown, and the stub always wrote to target/deploy-v3 whatever it was told.
set -uo pipefail
HERE=$(cd "$(dirname "$0")/../../.." && pwd)
REAL=${SOLANA_442_REAL:-$HOME/.local/share/solana/install/releases/4.4.2/solana-release/bin}
[ -x "$REAL/solana-keygen" ] || { echo "need the real solana-keygen at $REAL (set SOLANA_442_REAL)" >&2; exit 2; }
W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
FAIL=0
fail() { echo "FAIL: $*"; FAIL=1; }

mkdir -p "$W/shim"
cat > "$W/shim/solana" <<EOF
#!/usr/bin/env bash
echo "solana \$*" >> "\$SHIM_LOG"
case "\$1 \$2" in
  "program show") { [ "\${SHIM_ONCHAIN:-0}" = 1 ] || grep -q '^solana program deploy' "\$SHIM_LOG"; } && exit 0 || exit 1 ;;
  "program deploy") cp "\$3" "\$SHIM_LOG.deployed" 2>/dev/null; exit 0 ;;
esac
exec "$REAL/solana" "\$@"
EOF
cat > "$W/shim/cargo-build-sbf" <<'EOF'
#!/usr/bin/env bash
echo "cargo-build-sbf $*" >> "$SHIM_LOG"
out=target/deploy
while [ $# -gt 0 ]; do [ "$1" = --sbf-out-dir ] && out=$2; shift; done
mkdir -p "$out" && echo FRESH > "$out/pockets.so"
EOF
chmod +x "$W/shim/solana" "$W/shim/cargo-build-sbf"

mkrepo() {
  local id=$1 dir=$2
  mkdir -p "$dir/programs/pockets/src" "$dir/target/deploy-v3" "$dir/target/deploy"
  cp "$HERE/programs/pockets/deploy-devnet.sh" "$dir/programs/pockets/"
  printf 'declare_id!("%s");\n' "$id" > "$dir/programs/pockets/src/lib.rs"
  printf '[programs.localnet]\npockets = "%s"\n\n[programs.devnet]\npockets = "%s"\n\n[provider]\ncluster = "localnet"\n' "$id" "$id" > "$dir/Anchor.toml"
  # a binary left by an earlier build, for another id: it must never be what gets deployed
  echo STALE > "$dir/target/deploy-v3/pockets.so"
  echo STALE > "$dir/target/deploy/pockets.so"
}
run() { # dir onchain [args]
  local dir=$1 onchain=$2; shift 2
  : > "$W/log"; rm -f "$W/log.deployed"
  SHIM_LOG="$W/log" SHIM_ONCHAIN=$onchain SOLANA_442="$W/shim" bash "$dir/programs/pockets/deploy-devnet.sh" "$@" > "$W/out" 2>&1
  RC=$?
}

"$REAL/solana-keygen" new --no-bip39-passphrase --silent --force -o "$W/right.json" >/dev/null
"$REAL/solana-keygen" new --no-bip39-passphrase --silent --force -o "$W/other.json" >/dev/null
RIGHT=$("$REAL/solana-keygen" pubkey "$W/right.json")
OTHER=$("$REAL/solana-keygen" pubkey "$W/other.json")

# 1. the program is already on devnet and the caller passes a keypair for ANOTHER address: whatever the script
#    does (refuse, or upgrade by address and ignore the key), it must not deploy to that other address
mkrepo "$RIGHT" "$W/r1"
run "$W/r1" 1 "$W/other.json"
if grep '^solana program deploy' "$W/log" | grep -qE -- "$OTHER|$W/other.json"; then fail "upgrade with a stray keypair deployed to another address: $(grep '^solana program deploy' "$W/log")"; fi

# 2. every deploy and every program query goes to devnet (a missing --url uses the machine's configured cluster)
mkrepo "$RIGHT" "$W/r2"
run "$W/r2" 1
[ $RC = 0 ] || fail "upgrade should succeed, rc=$RC: $(cat "$W/out")"
if grep '^solana program' "$W/log" | grep -qv -- '--url devnet'; then fail "a solana program call has no --url devnet: $(grep '^solana program' "$W/log" | grep -v -- '--url devnet')"; fi
run "$W/r2" 0 "$W/right.json"
if grep '^solana program' "$W/log" | grep -qv -- '--url devnet'; then fail "first deploy: a solana program call has no --url devnet"; fi

# 3. what gets deployed is what this run just built, not a stale file at a path the build did not write
mkrepo "$RIGHT" "$W/r3"
run "$W/r3" 1
[ "$(cat "$W/log.deployed" 2>/dev/null)" = FRESH ] || fail "deployed a binary this run did not build (got '$(cat "$W/log.deployed" 2>/dev/null)')"

# 4. the build asks for SBPF v3 (devnet refuses v0 to v2)
grep -q '^cargo-build-sbf .*--arch v3' "$W/log" || fail "the build was not asked for --arch v3: $(grep '^cargo-build-sbf' "$W/log")"

[ $FAIL = 0 ] && echo "deploy script r9: all attacks refused or behaved" || exit 1
