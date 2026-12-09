#!/usr/bin/env bash
# Adversary round 8 against programs/pockets/deploy-devnet.sh. No network: the script runs in a scratch copy
# of the repo (script, lib.rs, Anchor.toml) with a shim `solana` and a stub `cargo-build-sbf` first on its
# tool path (SOLANA_442). The shim records every call and answers `program show` from $SHIM_ONCHAIN; only
# `solana address -k` is the real CLI, so the keypair check is the real one. Run:
#   bash programs/pockets/tests/deploy_script_r8.sh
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
# the real CLI refuses an id or a signer source with a carriage return in it (checked by hand, 4.4.2)
case "\$*" in *\$'\r'*) echo "shim: unrecognized pubkey" >&2; exit 2 ;; esac
case "\$1 \$2" in
  "program show") { [ "\${SHIM_ONCHAIN:-0}" = 1 ] || grep -q '^solana program deploy' "\$SHIM_LOG"; } && exit 0 || exit 1 ;;
  "program deploy") exit 0 ;;
esac
exec "$REAL/solana" "\$@"
EOF
cat > "$W/shim/cargo-build-sbf" <<'EOF'
#!/usr/bin/env bash
echo "cargo-build-sbf $*" >> "$SHIM_LOG"
mkdir -p target/deploy-v3 && : > target/deploy-v3/pockets.so
EOF
chmod +x "$W/shim/solana" "$W/shim/cargo-build-sbf"

# a repo copy whose declared id is $1 (and Anchor.toml agrees unless told otherwise)
mkrepo() {
  local id=$1 dir=$2
  mkdir -p "$dir/programs/pockets/src"
  cp "$HERE/programs/pockets/deploy-devnet.sh" "$dir/programs/pockets/"
  printf 'declare_id!("%s");\n' "$id" > "$dir/programs/pockets/src/lib.rs"
  printf '[programs.localnet]\npockets = "%s"\n\n[programs.devnet]\npockets = "%s"\n\n[provider]\ncluster = "localnet"\n' "$id" "$id" > "$dir/Anchor.toml"
}
run() { # dir onchain [args]; output in $W/out, calls in $W/log
  local dir=$1 onchain=$2; shift 2
  : > "$W/log"
  SHIM_LOG="$W/log" SHIM_ONCHAIN=$onchain SOLANA_442="$W/shim" bash "$dir/programs/pockets/deploy-devnet.sh" "$@" > "$W/out" 2>&1
  RC=$?
}
deploys() { grep -c '^solana program deploy' "$W/log"; }

"$REAL/solana-keygen" new --no-bip39-passphrase --silent --force -o "$W/right.json" >/dev/null
"$REAL/solana-keygen" new --no-bip39-passphrase --silent --force -o "$W/other.json" >/dev/null
RIGHT=$("$REAL/solana-keygen" pubkey "$W/right.json")
OTHER=$("$REAL/solana-keygen" pubkey "$W/other.json")

# 1. upgrade: by address only, on devnet, at the declared id
mkrepo "$RIGHT" "$W/r1"
run "$W/r1" 1
[ $RC = 0 ] || fail "upgrade should succeed, rc=$RC: $(cat "$W/out")"
grep -q "^solana program deploy .* --program-id $RIGHT --url devnet" "$W/log" || fail "upgrade did not target the declared id: $(cat "$W/log")"

# 2. Anchor.toml disagrees (either cluster): refuse before any deploy
for net in localnet devnet; do
  mkrepo "$RIGHT" "$W/r2$net"
  sed -i "/^\[programs.$net\]/,/^\[/s/^pockets = .*/pockets = \"$OTHER\"/" "$W/r2$net/Anchor.toml"
  run "$W/r2$net" 1
  { [ $RC != 0 ] && [ "$(deploys)" = 0 ]; } || fail "Anchor.toml [$net] disagrees but the script went on (rc=$RC)"
done

# 3. first deploy with a keypair for another address: refuse, deploy nothing, print no key bytes
mkrepo "$RIGHT" "$W/r3"
run "$W/r3" 0 "$W/other.json"
{ [ $RC != 0 ] && [ "$(deploys)" = 0 ]; } || fail "a keypair for another address was accepted (rc=$RC)"
SECRET=$(tr -d '[] \n' < "$W/other.json" | cut -d, -f1-8)
if grep -qF "$SECRET" "$W/out" "$W/log"; then fail "key bytes reached the output or the tool calls"; fi

# 4. first deploy with the right keypair: allowed, signed by that keypair file, at the declared id
run "$W/r3" 0 "$W/right.json"
[ $RC = 0 ] || fail "first deploy with the right keypair should succeed, rc=$RC: $(cat "$W/out")"
grep -q "^solana program deploy .* --program-id $W/right.json --url devnet" "$W/log" || fail "first deploy did not use the keypair: $(cat "$W/log")"

# 5. first deploy without any keypair: refuse
run "$W/r3" 0
{ [ $RC != 0 ] && [ "$(deploys)" = 0 ]; } || fail "first deploy without a keypair went on (rc=$RC)"

# 6. a second declare_id! (e.g. a mainnet id behind a cfg) must not let the script pick one silently
mkrepo "$RIGHT" "$W/r6"
printf '#[cfg(feature = "mainnet")]\ndeclare_id!("%s");\n' "$OTHER" >> "$W/r6/programs/pockets/src/lib.rs"
run "$W/r6" 1
{ [ $RC != 0 ] && [ "$(deploys)" = 0 ]; } || fail "two declare_id! lines: the script deployed (rc=$RC)"

# 7. Windows line endings in lib.rs and Anchor.toml: must deploy to the clean id or refuse, never to "ID\r"
#    (the shim refuses such an id the way the real CLI does, so this only shows nothing slips past both)
mkrepo "$RIGHT" "$W/r7"
sed -i 's/$/\r/' "$W/r7/programs/pockets/src/lib.rs" "$W/r7/Anchor.toml"
run "$W/r7" 1
if grep '^solana program deploy' "$W/log" | grep -q "$(printf '\r')"; then fail "deployed to an id with a carriage return in it: $(cat -A "$W/log" | head -3)"; fi

# 8. the program is on devnet but `solana program show` failed (rate limit): a keypair for another address must still be refused
run "$W/r3" 0 "$W/other.json"
{ [ $RC != 0 ] && [ "$(deploys)" = 0 ]; } || fail "wrong keypair accepted when show failed (rc=$RC)"

[ $FAIL = 0 ] && echo "deploy script: all attacks refused or behaved" || exit 1
