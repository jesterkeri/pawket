#!/usr/bin/env bash
# Builds the pockets program as SBPF v3 and deploys or upgrades it on devnet at the id the source declares.
# Upgrades go by address and need only the upgrade authority (the default Solana CLI keypair). A first deploy
# also needs the program keypair, passed as $1, and it must match the declared id.
set -euo pipefail
KEYARG=${1:+$(realpath -m -- "$1")}            # resolve before the cd, so a relative path still works
cd "$(dirname "$0")/../.."
R=${SOLANA_442:-$HOME/.local/share/solana/install/releases/4.4.2/solana-release/bin}

ID=$(sed -n 's/^declare_id!("\([1-9A-HJ-NP-Za-km-z]*\)");/\1/p' programs/pockets/src/lib.rs)
[ -n "$ID" ] || { echo "no declare_id! in programs/pockets/src/lib.rs" >&2; exit 1; }
for net in localnet devnet; do
  got=$(sed -n "/^\[programs.$net\]/,/^\[/s/^pockets = \"\(.*\)\"/\1/p" Anchor.toml)
  [ "$got" = "$ID" ] || { echo "Anchor.toml [programs.$net] pockets = '$got', source declares $ID" >&2; exit 1; }
done

if "$R/solana" program show "$ID" --url devnet >/dev/null 2>&1; then
  TARGET=$ID                                   # upgrade: an address is enough
else
  KEY=${KEYARG:?"$ID is not on devnet yet: pass the program keypair file for the first deploy"}
  [ "$("$R/solana" address -k "$KEY")" = "$ID" ] || { echo "$KEY is not the keypair for $ID" >&2; exit 1; }
  TARGET=$KEY
fi

PATH=$R:$PATH cargo-build-sbf --manifest-path programs/pockets/Cargo.toml --sbf-out-dir target/deploy-v3 --arch v3
"$R/solana" program deploy target/deploy-v3/pockets.so --program-id "$TARGET" --url devnet \
  --max-sign-attempts 50 --with-compute-unit-price 10000
"$R/solana" program show "$ID" --url devnet
