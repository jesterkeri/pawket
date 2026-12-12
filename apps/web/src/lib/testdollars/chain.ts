// The slice of the Solana network the grants need, so tests can run it against
// an offline SPL Token program. Server only.
import { createHash } from "node:crypto";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import bs58 from "bs58";
import { fetchWithin } from "@/lib/supabase/deadline";
import { DECIMALS, LAZORKIT_PROGRAM, LAZORKIT_VAULT_SEED, LAZORKIT_WALLET_ACCOUNT, TEST_DOLLAR_MINT } from "./config";

/** Longest wait for one RPC request. */
const RPC_TIMEOUT_MS = 15_000;
/** Every RPC call one request makes, together, ends within this of the chain being made (see deps.ts). */
export const CHAIN_BUDGET_MS = 40_000;
/** Least time left on the chain budget for a send to start. */
const SEND_MIN_MS = 2_000;
/** Longest wait for a sent transaction's marker to be final (about 13 s on devnet) or provably never to land.
 *  Past it the outcome is not known yet: the reservation is kept and the sweep in grant.ts settles it later.
 *  The chain budget above ends it sooner when less of it is left. One RPC request may overrun it. */
const CONFIRM_DEADLINE_MS = 30_000;
const POLL_MS = 1_000;

/** Thrown only when a transaction certainly minted nothing: it never went out (refused by the node's own preflight
 *  simulation, or no time left to send), or its marker proves it can never land. Its reservation can be given back. */
export class NotSentError extends Error {}

/** The JSON-RPC code a node answers when its preflight simulation of a sendTransaction failed: it forwarded nothing. */
const PREFLIGHT_FAILURE = -32002;

/** Solana's transaction errors without data (TransactionError in solana-sdk), as a node writes them; AlreadyProcessed
 *  is left out on purpose (it means the transaction is in a block). */
const TX_ERRORS = new Set([
  "AccountInUse", "AccountLoadedTwice", "AccountNotFound", "ProgramAccountNotFound", "InsufficientFundsForFee",
  "InvalidAccountForFee", "BlockhashNotFound", "CallChainTooDeep", "MissingSignatureForFee", "InvalidAccountIndex",
  "SignatureFailure", "InvalidProgramForExecution", "SanitizeFailure", "ClusterMaintenance", "AccountBorrowOutstanding",
  "WouldExceedMaxBlockCostLimit", "UnsupportedVersion", "InvalidWritableAccount", "WouldExceedMaxAccountCostLimit",
  "WouldExceedAccountDataBlockLimit", "TooManyAccountLocks", "AddressLookupTableNotFound", "InvalidAddressLookupTableOwner",
  "InvalidAddressLookupTableData", "InvalidAddressLookupTableIndex", "InvalidRentPayingAccount", "WouldExceedMaxVoteCostLimit",
  "WouldExceedAccountDataTotalLimit", "MaxLoadedAccountsDataSizeExceeded", "InvalidLoadedAccountsDataSizeLimit",
  "ResanitizationNeeded", "UnbalancedTransaction", "ProgramCacheHitMaxLimit", "CommitCancelled",
]);
const isIndex = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 255;
/** Solana's instruction errors without data (InstructionError in solana-sdk), as a node writes them. */
const INSTRUCTION_ERRORS = new Set([
  "GenericError", "InvalidArgument", "InvalidInstructionData", "InvalidAccountData", "AccountDataTooSmall", "InsufficientFunds",
  "IncorrectProgramId", "MissingRequiredSignature", "AccountAlreadyInitialized", "UninitializedAccount", "UnbalancedInstruction",
  "ModifiedProgramId", "ExternalAccountLamportSpend", "ExternalAccountDataModified", "ReadonlyLamportChange", "ReadonlyDataModified",
  "DuplicateAccountIndex", "ExecutableModified", "RentEpochModified", "NotEnoughAccountKeys", "AccountDataSizeChanged",
  "AccountNotExecutable", "AccountBorrowFailed", "AccountBorrowOutstanding", "DuplicateAccountOutOfSync", "InvalidError",
  "ExecutableDataModified", "ExecutableLamportChange", "ExecutableAccountNotRentExempt", "UnsupportedProgramId", "CallDepth",
  "MissingAccount", "ReentrancyNotAllowed", "MaxSeedLengthExceeded", "InvalidSeeds", "InvalidRealloc",
  "ComputationalBudgetExceeded", "PrivilegeEscalation", "ProgramEnvironmentSetupFailure", "ProgramFailedToComplete",
  "ProgramFailedToCompile", "Immutable", "IncorrectAuthority", "AccountNotRentExempt", "InvalidAccountOwner",
  "ArithmeticOverflow", "UnsupportedSysvar", "IllegalOwner", "MaxAccountsDataAllocationsExceeded", "MaxAccountsExceeded",
  "MaxInstructionTraceLengthExceeded", "BuiltinProgramsMustConsumeComputeUnits", "BorshIoError",
]);
/** An instruction error in a shape Solana gives: one of INSTRUCTION_ERRORS, Custom with a u32 code, or BorshIoError with
 *  its text (older nodes). */
const isInstructionError = (e: unknown): boolean => {
  if (typeof e === "string") return INSTRUCTION_ERRORS.has(e);
  if (typeof e !== "object" || e === null || Array.isArray(e)) return false;
  const keys = Object.keys(e);
  if (keys.length !== 1) return false;
  const v = (e as Record<string, unknown>)[keys[0]!];
  if (keys[0] === "Custom") return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xffffffff;
  if (keys[0] === "BorshIoError") return typeof v === "string";
  return false;
};
/** A transaction error in a shape Solana gives: one of TX_ERRORS, or one of its variants that carry data. */
const isTxError = (err: unknown): boolean => {
  if (typeof err === "string") return TX_ERRORS.has(err);
  if (typeof err !== "object" || err === null || Array.isArray(err)) return false;
  const keys = Object.keys(err);
  if (keys.length !== 1) return false;
  const v = (err as Record<string, unknown>)[keys[0]!];
  switch (keys[0]) {
    case "InstructionError":
      return Array.isArray(v) && v.length === 2 && isIndex(v[0]) && isInstructionError(v[1]);
    case "DuplicateInstruction":
      return isIndex(v);
    case "InsufficientFundsForRent":
    case "ProgramExecutionTemporarilyRestricted":
      return typeof v === "object" && v !== null && isIndex((v as { account_index?: unknown }).account_index);
    default:
      return false;
  }
};

/** The node's own answer that its preflight simulation refused the transaction, so it never went out: the preflight
 *  failure code with the simulation's structured transaction error. Read from the node's JSON, never from message text.
 *  "AlreadyProcessed" means it is in a block, and anything less than this answer may mean it went out. */
export const preflightRefused = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null || Array.isArray(error)) return false;
  // a whole JSON-RPC error object: its integer code, its text, and the simulation's data
  const { code, message, data } = error as { code?: unknown; message?: unknown; data?: unknown };
  if (code !== PREFLIGHT_FAILURE || typeof message !== "string" || typeof data !== "object" || data === null || Array.isArray(data)) return false;
  return isTxError((data as { err?: unknown }).err);
};

/** The node's answer to this send, read as a JSON-RPC 2.0 reply: its error only when the reply is well formed, carries
 *  this request's id, and has an error and no result. Anything else is no answer at all. */
export const sendReply = (status: number, body: unknown, id: string): { error: unknown } | { result: unknown } | null => {
  if (status !== 200 || typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (b.jsonrpc !== "2.0" || b.id !== id || ("error" in b) === ("result" in b)) return null;
  return "error" in b ? { error: b.error } : { result: b.result };
};

type AccountView = { owner: PublicKey; data: Uint8Array; executable: boolean } | null;
/** A LazorKit v2 wallet account: owned by its program, its wallet discriminator first. */
export const isLazorkitWallet = (a: AccountView): boolean =>
  a !== null && a.owner.equals(LAZORKIT_PROGRAM) && a.data.length > 0 && a.data[0] === LAZORKIT_WALLET_ACCOUNT;
/** A vault its wallet can spend SOL from, as LazorKit's SDK checks it: not made yet (funding it makes a plain account),
 *  or a plain System Program account with no data. One assigned to another program or given data cannot pay deposits. */
export const fundableVault = (v: AccountView): boolean =>
  v === null || (v.owner.equals(SystemProgram.programId) && v.data.length === 0 && !v.executable);
/** Reads `wallet` and, when it is a LazorKit v2 wallet account, its vault: whether the vault can be funded for it.
 *  null: the node shows no account there (not made, or not seen yet by this node), so it cannot say. The vault is read
 *  at a slot no older than the wallet's (a vault missing from an older state proves nothing); a node that cannot
 *  answer that new throws, so the caller answers busy. */
export async function walletFundable(connection: Connection, wallet: PublicKey): Promise<boolean | null> {
  const a = await connection.getAccountInfoAndContext(wallet, "confirmed");
  if (a.value === null) return null;
  if (!isLazorkitWallet(a.value)) return false;
  const v = await connection.getAccountInfoAndContext(lazorkitVault(wallet), { commitment: "confirmed", minContextSlot: a.context.slot });
  if (!(v.context.slot >= a.context.slot)) throw new Error("the vault read is older than the wallet read");
  return fundableVault(v.value);
}

/** The vault (the address that holds the funds) of a LazorKit v2 wallet account. */
export const lazorkitVault = (wallet: PublicKey): PublicKey =>
  PublicKey.findProgramAddressSync([Buffer.from(LAZORKIT_VAULT_SEED), wallet.toBuffer()], LAZORKIT_PROGRAM)[0];

export type Marker = { seed: string; address: PublicKey };
export type Entitlement = { kind: "signup" | "invoice"; id: string };

/**
 * The once-only marker of one entitlement: a 1-byte account owned by the System Program at the address derived
 * from the mint authority and a seed that names the entitlement (kind "signup" with the user id, or "invoice" with
 * the invoice id). The mint transaction creates it, and creating it fails when it already has data, so a second
 * transaction for the same entitlement always fails whole, minting nothing.
 */
export async function markerFor(authority: PublicKey, e: Entitlement): Promise<Marker> {
  const seed = createHash("sha256").update(`pawket-test-dollars:${e.kind}:${e.id.toLowerCase()}`).digest("hex").slice(0, 32);
  return { seed, address: await PublicKey.createWithSeed(authority, seed, SystemProgram.programId) };
}

/** What a finalized read of the marker account shows. */
export type MarkerRead = { exists: boolean; slot: number };

export type Chain = {
  genesisHash(): Promise<string>;
  /** A blockhash with the last block height it is valid at, from one answer, so the two always belong together. */
  latestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }>;
  /** The rent-exempt minimum for a 1-byte account, asked of the network (never assumed). */
  markerRent(): Promise<number>;
  /** Whether `wallet` is a LazorKit v2 wallet account (owned by its program, with its wallet discriminator) whose vault
   *  the wallet can spend from (see fundableVault), read at confirmed commitment, so a wallet made seconds ago counts.
   *  Throws when the network cannot say, an account it shows nothing at included (a linked wallet was proven on
   *  chain, so a node that shows none there is behind). */
  passkeyWallet(wallet: PublicKey): Promise<boolean>;
  /** Submits and waits until the transaction's marker is FINALIZED. Throws NotSentError only if it certainly minted nothing;
   *  any other throw means the outcome is not known yet. `lastValidBlockHeight` is the one that came with the blockhash. */
  sendAndConfirm(tx: Transaction, lastValidBlockHeight: number, marker: PublicKey): Promise<void>;
  /** The network's block height at FINALIZED commitment, and the slot it was read at, from one answer. */
  finalizedHeight(): Promise<{ height: number; slot: number }>;
  /** The marker account at FINALIZED commitment, read at a slot of at least `minSlot` (the node errors, or says which slot it
   *  answered for). `exists` means an account with the marker's one byte of data, owned by the System Program. */
  markerAt(marker: PublicKey, minSlot: number): Promise<MarkerRead>;
};

export type Proof = "landed" | "expired" | "unknown";

/**
 * What the chain proves about a transaction, from its marker alone:
 *   landed:  the marker exists at finalized commitment. The transaction ran whole, so the dollars were minted,
 *            and finalized state never rolls back.
 *   expired: the finalized block height is past the transaction's last valid block height, AND the marker is absent
 *            at finalized commitment in a read at a slot of at least the one that height was observed at. Every
 *            block the transaction could ever have been in is then an ancestor of that finalized state, which has
 *            no marker, so it can never land.
 *   unknown: anything else (a lagging or failing node, a height not yet past, an odd answer). Nothing is concluded.
 * This is the only evidence on which a sent reservation is ever given back.
 */
export async function proveMarker(chain: Pick<Chain, "finalizedHeight" | "markerAt">, marker: PublicKey, lastValidBlockHeight: number): Promise<Proof> {
  const { height, slot } = await chain.finalizedHeight();
  // A height and slot that cannot be real (not whole, negative, or a height past its slot: every block has its own slot)
  // prove nothing, and neither does a stored last valid height that could not have come from a real blockhash.
  if (!isHeight(height) || !isHeight(slot) || height > slot) return "unknown";
  const read = await chain.markerAt(marker, slot);
  // the read's own context first: a marker seen in a read that is not a real finalized one at that slot proves nothing,
  // present or absent
  if (!isHeight(read.slot) || read.slot < slot) return "unknown";
  if (read.exists === true) return "landed";
  if (read.exists !== false) return "unknown";
  return isHeight(lastValidBlockHeight) && lastValidBlockHeight > 0 && height > lastValidBlockHeight ? "expired" : "unknown";
}

/** A block height or slot as a real node gives one: a whole number, not negative. */
export const isHeight = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/** The mint transaction, signed by the authority (who also pays the fee and the account rents). In order: fund the marker,
 *  create it (fails when it already exists), create the token account if needed, mint, and for a sign-up send the wallet
 *  its deposit of devnet SOL (`depositLamports`, 0 for none). All or nothing. */
export function buildMintTransaction(
  authority: Keypair,
  owner: PublicKey,
  amount: bigint,
  blockhash: string,
  marker: Marker,
  markerLamports: number,
  depositLamports = 0,
): { tx: Transaction; signature: string } {
  // allowOwnerOffCurve: a smart wallet's address is a program address, not an ordinary key.
  const ata = getAssociatedTokenAddressSync(TEST_DOLLAR_MINT, owner, true, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
  const tx = new Transaction({ feePayer: authority.publicKey, recentBlockhash: blockhash });
  tx.add(
    // A transfer, not createAccount: someone sending lamports to the marker's address first cannot block it.
    SystemProgram.transfer({ fromPubkey: authority.publicKey, toPubkey: marker.address, lamports: markerLamports }),
    SystemProgram.allocate({
      accountPubkey: marker.address,
      basePubkey: authority.publicKey,
      seed: marker.seed,
      space: 1,
      programId: SystemProgram.programId,
    }),
    createAssociatedTokenAccountIdempotentInstruction(authority.publicKey, ata, owner, TEST_DOLLAR_MINT, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID),
    createMintToCheckedInstruction(TEST_DOLLAR_MINT, ata, authority.publicKey, amount, DECIMALS, [], TOKEN_PROGRAM_ID),
  );
  if (depositLamports > 0) tx.add(SystemProgram.transfer({ fromPubkey: authority.publicKey, toPubkey: owner, lamports: depositLamports }));
  tx.sign(authority);
  return { tx, signature: bs58.encode(tx.signature as Uint8Array) };
}

/** A chain for one request: made per request, so `end` bounds all of that request's RPC calls together. */
export function rpcChain(rpcUrl: string, end = performance.now() + CHAIN_BUDGET_MS): Chain {
  // Every RPC request has a deadline, all of them together end by `end`, and web3.js's own retries on a busy
  // node (each with a fresh wait) are off: a busy node is a failed call, which the grant handles.
  const connection = new Connection(rpcUrl, { commitment: "confirmed", fetch: fetchWithin(end, RPC_TIMEOUT_MS), disableRetryOnRateLimit: true });
  const finalizedHeight = async () => {
    // One answer for both, so the slot is the one the height was read at.
    const e = await connection.getEpochInfo("finalized");
    if (typeof e.blockHeight !== "number" || typeof e.absoluteSlot !== "number") throw new Error("the node did not give a finalized block height");
    return { height: e.blockHeight, slot: e.absoluteSlot };
  };
  const markerAt = async (marker: PublicKey, minSlot: number): Promise<MarkerRead> => {
    const r = await connection.getAccountInfoAndContext(marker, { commitment: "finalized", minContextSlot: minSlot });
    const a = r.value;
    return { exists: a !== null && a.owner.equals(SystemProgram.programId) && a.data.length === 1, slot: r.context.slot };
  };
  // The JSON-RPC send by hand: web3.js wraps a send's error and drops its code and simulation result, which are the
  // only proof that nothing went out.
  const rpcFetch = fetchWithin(end, RPC_TIMEOUT_MS);
  const send = async (raw: Buffer) => {
    // an id of this send's own, so only the reply to it can say it was refused
    const id = crypto.randomUUID();
    const res = await rpcFetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "sendTransaction",
        params: [raw.toString("base64"), { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed" }],
      }),
    });
    const reply = sendReply(res.status, await res.json().catch(() => null), id);
    if (reply && "error" in reply && preflightRefused(reply.error)) throw new NotSentError("refused by the node's preflight");
    if (!reply || !("result" in reply) || typeof reply.result !== "string") throw new Error("the node gave no clear answer; the transaction may have gone out");
  };
  return {
    genesisHash: () => connection.getGenesisHash(),
    latestBlockhash: () => connection.getLatestBlockhash("confirmed"),
    markerRent: () => connection.getMinimumBalanceForRentExemption(1),
    passkeyWallet: async (wallet) => {
      const fundable = await walletFundable(connection, wallet);
      if (fundable === null) throw new Error("the wallet account is not visible yet");
      return fundable;
    },
    finalizedHeight,
    markerAt,
    async sendAndConfirm(tx, lastValidBlockHeight, marker) {
      // Too little time left to send and hear back: certainly not sent, so the reservation can be given back.
      if (end - performance.now() < SEND_MIN_MS) throw new NotSentError("out of time before sending");
      // Preflight on: a transaction the network rejects never lands. Only the node's preflight refusal (see
      // preflightRefused) means it was not submitted; a timeout, a dropped connection or any other answer does not.
      await send(tx.serialize());
      // Polled over plain requests (no websocket). Only the marker at finalized commitment says anything: success once
      // it exists, release once it provably never will (see proveMarker). A signature's status says neither.
      // A clock that never steps backwards, so the deadline holds whatever the wall clock does.
      const until = Math.min(performance.now() + CONFIRM_DEADLINE_MS, end);
      while (performance.now() < until) {
        try {
          const proof = await proveMarker({ finalizedHeight, markerAt }, marker, lastValidBlockHeight);
          if (proof === "landed") return;
          if (proof === "expired") throw new NotSentError("expired unconfirmed");
        } catch (e) {
          if (e instanceof NotSentError) throw e;
          // the node did not answer: keep asking until the deadline
        }
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
      throw new Error("not final yet; the outcome is not known");
    },
  };
}
