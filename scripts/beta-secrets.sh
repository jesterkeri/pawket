#!/usr/bin/env bash
# Adds the beta site's secrets to the Vercel project pawket-beta (Production), one at a time.
# Run it yourself in a terminal: it asks for the pasted values with hidden prompts and never prints a secret,
# only names, public addresses and OK or FAILED. Each value is sent to Vercel on stdin, never on a command line.
#
#   bash scripts/beta-secrets.sh            # all six
#   bash scripts/beta-secrets.sh COINGECKO_API_KEY   # only the ones named
set -euo pipefail

PROJECT=pawket-beta
TARGET=production
SOLANA_DIR="$HOME/.config/solana"
MINT_KEY="$SOLANA_DIR/pawket-devnet-mint-authority.json"
SPONSOR_KEY="$SOLANA_DIR/pawket-devnet-sponsor.json"
ALL=(NEXT_PUBLIC_SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY TEST_DOLLAR_MINT_AUTHORITY_SECRET PAWKET_SPONSOR_SECRET_KEY COINGECKO_API_KEY COINGECKO_PLAN)
if [ $# -eq 0 ]; then WANT=("${ALL[@]}"); else WANT=("$@"); fi

command -v vercel >/dev/null || { echo "The Vercel CLI is not installed (npm i -g vercel)."; exit 1; }
vercel whoami >/dev/null 2>&1 || { echo "Sign in to Vercel first: vercel login"; exit 1; }

# send NAME [--sensitive]: the value comes on stdin; its output is hidden, only the result is shown
send() {
  local name=$1; shift
  if vercel env add "$name" "$TARGET" --project "$PROJECT" --force --yes "$@" >/dev/null 2>&1; then
    echo "  $name: OK"
  else
    echo "  $name: FAILED (run again with only this name: bash scripts/beta-secrets.sh $name)"
  fi
}

# ask NAME "where to find it" [--sensitive]: a hidden prompt, refused if empty
ask() {
  local name=$1 hint=$2; shift 2
  local v=""
  while [ -z "$v" ]; do
    printf '%s\n  (%s)\n  Paste it and press Enter (nothing is shown): ' "$name" "$hint"
    IFS= read -rs v; echo
    v="${v#"${v%%[![:space:]]*}"}"; v="${v%"${v##*[![:space:]]}"}"
  done
  printf '%s' "$v" | send "$name" "$@"
  unset v
}

pubkey() { solana-keygen pubkey "$1" 2>/dev/null || echo "(could not read the public address)"; }
balance() { solana balance "$1" --url devnet 2>/dev/null || echo "(could not read the balance)"; }

for name in "${WANT[@]}"; do
  case "$name" in
    NEXT_PUBLIC_SUPABASE_ANON_KEY)
      ask "$name" "Supabase dashboard, project pawket, Project Settings, API Keys: the anon (publishable) key" ;;
    SUPABASE_SERVICE_ROLE_KEY)
      ask "$name" "same page: the service_role (secret) key. Server only" --sensitive ;;
    TEST_DOLLAR_MINT_AUTHORITY_SECRET)
      [ -f "$MINT_KEY" ] || { echo "  $name: FAILED ($MINT_KEY not found)"; continue; }
      echo "$name (from $MINT_KEY)"
      send "$name" --sensitive < "$MINT_KEY"
      a=$(pubkey "$MINT_KEY"); echo "  its address: $a, devnet balance: $(balance "$a")" ;;
    PAWKET_SPONSOR_SECRET_KEY)
      if [ ! -f "$SPONSOR_KEY" ]; then
        echo "No sponsor key yet: making a new devnet key that holds nothing else, at $SPONSOR_KEY"
        (umask 077; solana-keygen new --no-bip39-passphrase --silent -o "$SPONSOR_KEY" >/dev/null)
      fi
      echo "$name (from $SPONSOR_KEY)"
      send "$name" --sensitive < "$SPONSOR_KEY"
      a=$(pubkey "$SPONSOR_KEY"); echo "  its address: $a, devnet balance: $(balance "$a")"
      echo "  It pays the network fee when someone pays an invoice, so it needs a little devnet SOL." ;;
    COINGECKO_API_KEY)
      ask "$name" "CoinGecko developer dashboard: your API key" --sensitive ;;
    COINGECKO_PLAN)
      printf 'COINGECKO_PLAN: demo or pro? [demo] '; IFS= read -r plan; plan=${plan:-demo}
      case "$plan" in demo|pro) printf '%s' "$plan" | send "$name" ;; *) echo "  $name: FAILED (must be demo or pro)" ;; esac ;;
    *) echo "Unknown name: $name (expected one of: ${ALL[*]})" ;;
  esac
done

echo
echo "Done. The site picks these up on its next deploy: tell Claude, and it redeploys and tests the demo journey."
