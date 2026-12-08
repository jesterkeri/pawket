import { ComputeBudgetProgram, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import {
  INVOICE_CANCELLED,
  INVOICE_OPEN,
  INVOICE_PAID,
  PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  associatedTokenAddress,
  decodeGoal,
  decodeInvoice,
  decodeProfile,
  goalPda,
  invoicePda,
  mintFor,
  payInvoice,
  profilePda,
  vaultPda,
  type Cluster,
} from "@pawket/pockets-client";
import type { PublicInvoiceRecord } from "@/lib/data/invoices";
import type { ChainReader, RawAccount } from "./chain";
import { MAX_TOKEN_ACCOUNTS, TokenListIncomplete } from "./network";
import { onchainInvoiceId } from "./invoice-id";
import { signAsSponsor } from "./sponsor";

/** Compute units asked for. pay_invoice with the most goals a profile may have is measured in the tests. */
export const COMPUTE_UNIT_LIMIT = 400_000;
/**
 * A profile's goal ids only go up, and closed ones leave gaps. Live goals are found by reading ids from the
 * newest down, stopping once all `goalCount` are found. The scan is bounded by time (this) and by reads
 * (MAX_GOAL_SCAN_CALLS); past either the request says the owner has too many past goals for this link to pay
 * right now (REASONS.goalHistory), rather than keep the payer waiting or call it a network error. Closed goals
 * cost nothing only while the live goals are among the newest ids; live goals older than the bound cannot be reached.
 */
export const GOAL_SCAN_DEADLINE_MS = 20_000;
/** And at most this many reads (20,000 goal ids), so one request's RPC calls are bounded by count too. */
export const MAX_GOAL_SCAN_CALLS = 200;
/** Ids per getAccounts call (the RPC maximum), and calls sent at once. */
const GOAL_BATCH = 100;
const GOAL_WAVE = 5;

export type Built = { ok: true; transaction: string; message: string; /** the invoice owner's profile, for the per-owner limit */ ownerProfile: string };
export type Refused = { ok: false; status: number; reason: string };

const refuse = (status: number, reason: string): Refused => ({ ok: false, status, reason });

const NOT_READY = "This invoice isn't ready to be paid yet. Ask the person who sent it to check it in Pawket.";
export const REASONS = {
  badWallet: "That wallet address doesn't look right.",
  cantSign: "This wallet can’t pay through this link yet. Please use a compatible Solana wallet.",
  missing: "We can't find that invoice. Check the link with the person who sent it.",
  cancelled: "This invoice was cancelled, so it can't be paid.",
  paid: "This invoice has already been paid.",
  notReady: NOT_READY,
  notSetUp: "The person you're paying hasn't finished setting up to get paid. Ask them to open Pawket.",
  notYours: "That invoice doesn't belong to this account, so it can't be paid.",
  cantReceive: "The person you're paying can't receive dollars right now. Ask them to check Pawket.",
  noDollars: "Your wallet doesn't hold any of the dollars this invoice is paid in.",
  frozen: "Your wallet's dollar account is locked, so it can't pay this invoice.",
  tooBusy: "There are too many payment requests right now. Try again in a few minutes.",
  network: "Pawket can't reach the network right now. Nothing was sent. Try again in a moment.",
  unavailable: "Payments are temporarily unavailable. Please try again in a few minutes.",
  cantCheckBalance: "We couldn't check your balance right now. Try again in a moment.",
  goalHistory: "The person you're paying has too many past goals for this link to pay right now. Ask them to check Pawket.",
  updating: "This invoice is being updated. Try again shortly.",
  notOn: "Payments aren't switched on yet. Try again later.",
} as const;

/** Exact: every digit down to the millionth that is not zero, and at least cents ("1.999999", "100.00"). */
export const dollars = (units: bigint): string => {
  const whole = units / 1_000_000n;
  const frac = (units % 1_000_000n).toString().padStart(6, "0").replace(/0{1,4}$/, "");
  return `${whole.toLocaleString("en-US")}.${frac.padEnd(2, "0")}`;
};

/** The payer's token account fields (SPL layout: mint 0, owner 32, amount 64, state 108). */
function readTokenAccount(data: Uint8Array) {
  if (data.length < 165) return null;
  const b = Buffer.from(data.buffer, data.byteOffset, data.length);
  return { mint: new PublicKey(b.subarray(0, 32)), owner: new PublicKey(b.subarray(32, 64)), amount: b.readBigUInt64LE(64), state: b[108]! };
}

/** The payer's key, or why it is not one: not a canonical address, or the sponsor or the program. */
export function payerKey(account: string, sponsor: Keypair): PublicKey | Refused {
  let payer: PublicKey;
  try {
    payer = new PublicKey(account);
  } catch {
    return refuse(400, REASONS.badWallet);
  }
  if (payer.toBase58() !== account || payer.equals(sponsor.publicKey) || payer.equals(PROGRAM_ID)) return refuse(400, REASONS.badWallet);
  return payer;
}

/** Where the invoice's profile and on-chain invoice live, or why the database record cannot be paid. */
export function invoiceAddresses(record: PublicInvoiceRecord, cluster: Cluster) {
  if (record.state === "missing") return refuse(404, REASONS.missing);
  // A cancelled invoice still has its chain read: a payment that landed first shows paid (see checkInvoice).
  if (!record.from.wallet) return refuse(409, record.state === "cancelled" ? REASONS.cancelled : REASONS.notReady);
  let owner: PublicKey;
  try {
    owner = new PublicKey(record.from.wallet);
  } catch {
    return refuse(409, record.state === "cancelled" ? REASONS.cancelled : REASONS.notReady);
  }
  const profileAddr = profilePda(owner)[0];
  return {
    record, owner, mint: mintFor(cluster), profileAddr,
    invoiceAddr: invoicePda(profileAddr, onchainInvoiceId(record.id))[0],
    vaultAddr: vaultPda(profileAddr)[0],
  };
}

/** A stored total (dollars) in base units, 6 decimals, exactly; null when it has more than 6 decimals or is not a usable number. */
function baseUnits(total: number): bigint | null {
  // From 2^33 dollars up, neighbouring doubles are more than a millionth apart, so a stored 6-decimal total may already
  // have been rounded to a different one; below it every 6-decimal total is told apart, so the comparison is exact.
  if (!Number.isFinite(total) || total < 0 || total >= 2 ** 33) return null;
  const text = total.toFixed(6);
  if (Number(text) !== total) return null;
  return BigInt(text.replace(".", ""));
}

/**
 * The database and the chain must agree before a payer is shown or asked to sign anything. For a USD invoice the
 * stored total in base units must equal the on-chain amount; if not, the invoice is being updated (the on-chain
 * amount is authoritative for the transaction, so a different stored amount is never offered). Other currencies
 * have no direct comparison and keep their behaviour.
 */
export function amountsAgree(record: PublicInvoiceRecord, onchain: bigint): Refused | null {
  if (record.state === "missing" || record.currency !== "USD") return null;
  return baseUnits(record.total) === onchain ? null : refuse(409, REASONS.updating);
}

/** First 4 + "…" + last 4 characters of a wallet address. */
export const shortAddress = (a: string): string => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** The recipient's profile, vault and invoice as the chain holds them, or why it cannot be paid now (paid, cancelled, not set up, vault frozen). */
export function checkInvoice(
  owner: PublicKey,
  mint: PublicKey,
  profileAddr: PublicKey,
  profileAcct: RawAccount | null,
  invoiceAcct: RawAccount | null,
  vaultAcct: RawAccount | null,
  cancelledInDb = false,
) {
  const found = chainInvoice(owner, mint, profileAddr, profileAcct, invoiceAcct, vaultAcct);
  // The database's cancellation stands unless the chain shows the invoice paid: a payment that lands first shows paid.
  if (cancelledInDb && !("ok" in found && found.reason === REASONS.paid)) return refuse(409, REASONS.cancelled);
  return found;
}

function chainInvoice(
  owner: PublicKey,
  mint: PublicKey,
  profileAddr: PublicKey,
  profileAcct: RawAccount | null,
  invoiceAcct: RawAccount | null,
  vaultAcct: RawAccount | null,
) {
  if (!profileAcct || !profileAcct.owner.equals(PROGRAM_ID)) return refuse(409, REASONS.notSetUp);
  let profile;
  try {
    profile = decodeProfile(profileAcct.data);
  } catch {
    return refuse(409, REASONS.notSetUp);
  }
  if (!profile.owner.equals(owner) || !profile.mint.equals(mint)) return refuse(409, REASONS.notSetUp);

  if (!invoiceAcct || !invoiceAcct.owner.equals(PROGRAM_ID)) return refuse(409, NOT_READY);
  let invoice;
  try {
    invoice = decodeInvoice(invoiceAcct.data);
  } catch {
    return refuse(409, NOT_READY);
  }
  if (!invoice.profile.equals(profileAddr)) return refuse(409, REASONS.notYours);
  if (invoice.status === INVOICE_PAID) return refuse(409, REASONS.paid);
  if (invoice.status === INVOICE_CANCELLED) return refuse(409, REASONS.cancelled);
  if (invoice.status !== INVOICE_OPEN || invoice.amount <= 0n) return refuse(409, NOT_READY);

  // The vault must take the money: the mint's issuer can freeze it (Circle can, on mainnet), and then the program refuses.
  if (!vaultAcct || !vaultAcct.owner.equals(TOKEN_PROGRAM_ID)) return refuse(409, REASONS.notSetUp);
  const vault = readTokenAccount(vaultAcct.data);
  if (!vault || !vault.mint.equals(mint) || !vault.owner.equals(profileAddr) || vault.state === 0) return refuse(409, REASONS.notSetUp);
  if (vault.state === 2) return refuse(409, REASONS.cantReceive);
  return { profile, invoice };
}

/** "Pay invoice INV-0042", or "Pay invoice" for a number not in the database's usual shape (INV- and 4 to 12
 *  digits): an owner can edit their row, and a long number would push the amount out of the wallet's view. */
export const invoiceTitle = (n: string): string => (/^INV-[0-9]{4,12}$/.test(n) ? `Pay invoice ${n}` : "Pay invoice");

/**
 * A name from the database, shown inside a wallet's message: one line, no control characters and no quote
 * marks of any kind (so it cannot close the quotes around it), at most 40 characters.
 */
// Hangul fillers and the Braille blank draw nothing but are letters or symbols, so they are named here. A name left
// with no letter, digit, symbol or punctuation is no name.
export const shownName = (name: string): string => {
  const shown =
    [...name.normalize("NFKC").replace(/[\t\n\v\f\r\u0085]/g, " ").replace(/[\p{Cc}\p{Cf}\u115f\u1160\u3164\uffa0\u2800\p{Zl}\p{Zp}\p{Pi}\p{Pf}"'`\u2018-\u201f\u2032-\u2037\u2039\u203a\u00ab\u00bb\u275b-\u2760\u276e\u276f\u2e42\u3003\u300c-\u300f\u301d-\u301f\uff02\uff07\u{1f676}-\u{1f678}\u{1d159}]/gu, "").replace(/\s+/g, " ").trim()].slice(0, 40).join("");
  return /[\p{L}\p{N}\p{S}\p{P}]/u.test(shown) ? shown : "";
};

/**
 * Who is being paid, for the wallet message and the Action card: the display name, quoted, or when there is none
 * (missing, empty, or empty once sanitised) the recipient's wallet address shortened. Never left out.
 */
export function recipientOf(record: Exclude<PublicInvoiceRecord, { state: "missing" }>): string {
  const name = record.from.name ? shownName(record.from.name) : "";
  return name ? `“${name}”` : shortAddress(record.from.wallet ?? "");
}

/**
 * Builds the sponsor-signed pay_invoice transaction for `account` to pay `record`, or says why not.
 *
 * Checks on chain, before anything is built: the invoice exists and is open, belongs to the recipient's
 * profile, the profile holds the cluster's mint, and the payer holds enough of that mint. The
 * transaction is built here from those facts (never from anything the client sent but its address),
 * and only then does the sponsor sign it, through signAsSponsor.
 *
 * Refusal order, a rule: the invoice and its on-chain amount first (including that the database and the chain
 * agree), then the payer's funds, then the goal scan. A payer who cannot pay never costs a goal scan.
 *
 * Cancellation: this route reads the chain at "confirmed", so it refuses a payer as soon as the cancellation is confirmed (refusing early costs the
 * payer nothing), and the program refuses to pay an invoice that is not open, so a payment transaction handed out
 * before the cancellation landed fails on chain after it.
 */
export async function buildPayTransaction(a: {
  record: PublicInvoiceRecord;
  account: string;
  cluster: Cluster;
  sponsor: Keypair;
  chain: ChainReader;
}): Promise<Built | Refused> {
  const { cluster, sponsor, chain } = a;

  const payer = payerKey(a.account, sponsor);
  if (!(payer instanceof PublicKey)) return payer;

  const where = invoiceAddresses(a.record, cluster);
  if ("ok" in where) return where;
  const { record, owner, mint, profileAddr, invoiceAddr, vaultAddr } = where;
  const ata = associatedTokenAddress(payer, mint);

  const [profileAcct, invoiceAcct, tokenAcct, vaultAcct] = await chain.getAccounts([profileAddr, invoiceAddr, ata, vaultAddr]);
  const open = checkInvoice(owner, mint, profileAddr, profileAcct ?? null, invoiceAcct ?? null, vaultAcct ?? null, record.state === "cancelled");
  if ("ok" in open) return open;
  const { profile, invoice } = open;
  const stale = amountsAgree(record, invoice.amount);
  if (stale) return stale;
  // Smart wallets (program-derived, off-curve addresses) are refused, after the invoice so a paid or cancelled invoice
  // says so first: Pawket's transaction needs the payer to sign directly (two top-level signers, the sponsor and the
  // payer), which an off-curve address cannot do. Paying from a smart wallet is a later feature.
  if (!PublicKey.isOnCurve(payer.toBytes())) return refuse(400, REASONS.cantSign);

  // The payer's dollars before the owner's goals: a payer who cannot pay costs at most two reads, whatever the
  // owner's history. The associated account first; the program takes any of the payer's accounts of the mint, so
  // the others are read only when that one cannot pay.
  const usable = (acct: RawAccount | null | undefined) => {
    if (!acct || !acct.owner.equals(TOKEN_PROGRAM_ID)) return null;
    const t = readTokenAccount(acct.data);
    return t && t.mint.equals(mint) && t.owner.equals(payer) && t.state !== 0 ? t : null;
  };
  let payerToken = ata;
  const first = usable(tokenAcct);
  if (!first || first.state === 2 || first.amount < invoice.amount) {
    const held: { address: PublicKey; token: NonNullable<ReturnType<typeof usable>> }[] = first ? [{ address: ata, token: first }] : [];
    if (chain.tokenAccountsOf) {
      // All of them (the program takes any): one linear pass, inside the request's time budget. A list that is too
      // long or cannot be read in full says nothing about what the payer holds, so it is never "not enough dollars".
      let listed;
      try {
        listed = await chain.tokenAccountsOf(payer, mint);
      } catch (e) {
        if (e instanceof TokenListIncomplete) return refuse(503, REASONS.cantCheckBalance);
        throw e;
      }
      if (listed.length > MAX_TOKEN_ACCOUNTS) return refuse(503, REASONS.cantCheckBalance);
      for (const o of listed) {
        const t = o.address.equals(ata) ? null : usable(o.account);
        if (t) held.push({ address: o.address, token: t });
      }
    }
    const open = held.filter((h) => h.token.state === 1);
    const enough = open.find((h) => h.token.amount >= invoice.amount);
    if (!enough) {
      if (open.length === 0) return refuse(409, held.length > 0 ? REASONS.frozen : REASONS.noDollars);
      const most = open.reduce((m, h) => (h.token.amount > m ? h.token.amount : m), 0n);
      // One account of the mint in all (none frozen): its amount is the wallet's whole balance, so the plain wording is
      // exact. With several, the program needs one open account to cover the invoice, so say that and give the largest.
      if (held.length === 1) return refuse(409, `Your wallet doesn't hold enough dollars to pay this invoice. It needs ${dollars(invoice.amount)} and has ${dollars(most)}.`);
      return refuse(409, `No single dollar account in your wallet holds enough to pay this invoice. It needs ${dollars(invoice.amount)}, and your largest usable account has ${dollars(most)}.`);
    }
    payerToken = enough.address;
  }

  // Every live goal: ids below nextGoalId, minus the closed ones, which no longer exist. Newest first, and only
  // until all goalCount are found, so a long history of closed goals costs nothing once they are behind.
  const goalIds: number[] = [];
  const scanEnd = performance.now() + GOAL_SCAN_DEADLINE_MS;
  let calls = 0;
  let next = profile.nextGoalId - 1;
  while (goalIds.length < profile.goalCount && next >= 0) {
    if (performance.now() > scanEnd || calls >= MAX_GOAL_SCAN_CALLS) return refuse(503, REASONS.goalHistory);
    const chunks: number[][] = [];
    for (let c = 0; c < GOAL_WAVE && next >= 0; c++) {
      const ids: number[] = [];
      for (; ids.length < GOAL_BATCH && next >= 0; next--) ids.push(next);
      chunks.push(ids);
    }
    calls += chunks.length;
    const answers = await Promise.all(chunks.map((ids) => chain.getAccounts(ids.map((id) => goalPda(profileAddr, id)[0]))));
    for (let c = 0; c < chunks.length; c++) {
      for (let i = 0; i < chunks[c]!.length; i++) {
        const id = chunks[c]![i]!;
        const g = answers[c]![i];
        // A closed goal's address can be sent lamports by anyone: an account there not owned by the program is no goal.
        if (!g || !g.owner.equals(PROGRAM_ID)) continue;
        let goal;
        try {
          goal = decodeGoal(g.data);
        } catch {
          return refuse(409, REASONS.notSetUp);
        }
        if (!goal.profile.equals(profileAddr) || goal.id !== id) return refuse(409, REASONS.notSetUp);
        goalIds.push(id);
      }
    }
  }
  goalIds.sort((a, b) => a - b);
  if (goalIds.length !== profile.goalCount) {
    // The chain read and the profile disagree (a read that lagged): never send a payment that would fail.
    return refuse(503, REASONS.network);
  }

  const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: await chain.latestBlockhash() });
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNIT_LIMIT }));
  tx.add(payInvoice({ payer, payerToken, profileOwner: owner, cluster, goalIds, amount: invoice.amount, id: onchainInvoiceId(record.id) }));

  const transaction = signAsSponsor(tx, sponsor, payer);
  // The amount comes first and the name is quoted, so nothing in a name can read as part of the amount.
  const who = `, to ${recipientOf(record)}`;
  return { ok: true, transaction, message: `${invoiceTitle(record.number)}: ${dollars(invoice.amount)} dollars${who}.`, ownerProfile: profileAddr.toBase58() };
}
