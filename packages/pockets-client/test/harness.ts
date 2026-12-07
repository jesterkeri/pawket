import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair, PublicKey, Transaction, TransactionInstruction, type Signer } from "@solana/web3.js";
import { FailedTransactionMetadata, LiteSVM, type TransactionMetadata } from "litesvm";
import { DEVNET_MINT, PROGRAM_ID, TOKEN_PROGRAM_ID, eventsFromInnerInstructions, type PocketsEvent } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
/** Built by `cargo-build-sbf --manifest-path programs/pockets/Cargo.toml --sbf-out-dir target/deploy` from the repo root. */
export const PROGRAM_SO = resolve(here, "../../../target/deploy/pockets.so");

export const USDC = 1_000_000n;

type SetAccountArg = Parameters<LiteSVM["setAccount"]>[0];
type KitTx = Parameters<LiteSVM["sendTransaction"]>[0];

const u64le = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};

export class Chain {
  svm = new LiteSVM();
  sponsor = Keypair.generate();

  constructor() {
    this.svm.addProgram(PROGRAM_ID.toBase58() as never, readFileSync(PROGRAM_SO));
    this.svm.airdrop(this.sponsor.publicKey.toBase58() as never, 100_000_000_000n as never);
    this.putMint();
  }

  private put(address: PublicKey, owner: PublicKey, data: Uint8Array) {
    const lamports = this.svm.minimumBalanceForRentExemption(BigInt(data.length));
    const acct = {
      address: address.toBase58(),
      data,
      executable: false,
      lamports,
      programAddress: owner.toBase58(),
      space: BigInt(data.length),
    };
    this.svm.setAccount(acct as unknown as SetAccountArg);
  }

  /** The mint at the devnet mint address: 6 decimals, no freeze authority (as the Rust tests do). */
  private putMint() {
    const d = Buffer.alloc(82);
    d.writeUInt32LE(1, 0); // mint authority: Some
    this.sponsor.publicKey.toBuffer().copy(d, 4);
    d.writeBigUInt64LE(0n, 36); // supply
    d[44] = 6; // decimals
    d[45] = 1; // initialized
    // freeze authority: None (zeros)
    this.put(DEVNET_MINT, TOKEN_PROGRAM_ID, d);
  }

  /** A token account holding `amount`, owned (SPL authority) by `owner`. */
  tokenAccount(owner: PublicKey, amount: bigint): PublicKey {
    const addr = Keypair.generate().publicKey;
    const d = Buffer.alloc(165);
    DEVNET_MINT.toBuffer().copy(d, 0);
    owner.toBuffer().copy(d, 32);
    d.writeBigUInt64LE(amount, 64);
    d[108] = 1; // state: initialized
    this.put(addr, TOKEN_PROGRAM_ID, d);
    return addr;
  }

  tokenBalance(addr: PublicKey): bigint {
    const a = this.svm.getAccount(addr.toBase58() as never) as unknown as { exists: boolean; data: Uint8Array };
    if (!a.exists) throw new Error("no such token account");
    return Buffer.from(a.data).readBigUInt64LE(64);
  }

  /** Raw account data, or null when the account does not exist. */
  data(addr: PublicKey): Uint8Array | null {
    const a = this.svm.getAccount(addr.toBase58() as never) as unknown as { exists: boolean; data: Uint8Array };
    return a.exists ? a.data : null;
  }

  lamports(addr: PublicKey): bigint {
    return this.svm.getBalance(addr.toBase58() as never) ?? 0n;
  }

  setTime(unix: bigint) {
    const c = this.svm.getClock();
    c.unixTimestamp = unix;
    this.svm.setClock(c);
  }

  /** A plain SPL token transfer (instruction 3), the kind that bypasses the program. */
  splTransfer(from: PublicKey, to: PublicKey, authority: PublicKey, amount: bigint): TransactionInstruction {
    return new TransactionInstruction({
      programId: TOKEN_PROGRAM_ID,
      keys: [
        { pubkey: from, isSigner: false, isWritable: true },
        { pubkey: to, isSigner: false, isWritable: true },
        { pubkey: authority, isSigner: true, isWritable: false },
      ],
      data: Buffer.concat([Buffer.from([3]), u64le(amount)]),
    });
  }

  /** Sends one instruction; the sponsor pays the fee. Returns the events decoded from inner instructions. */
  send(ix: TransactionInstruction, signers: Signer[] = []): { events: PocketsEvent[]; meta: TransactionMetadata } {
    const r = this.trySend(ix, signers);
    if (r.error) throw new Error(`transaction failed:\n${r.error}`);
    return { events: r.events, meta: r.meta! };
  }

  /** Like send but returns the failure's logs instead of throwing. */
  trySend(ix: TransactionInstruction, signers: Signer[] = []): { events: PocketsEvent[]; meta?: TransactionMetadata; error?: string } {
    this.svm.expireBlockhash();
    const tx = new Transaction({ feePayer: this.sponsor.publicKey, recentBlockhash: this.svm.latestBlockhash() }).add(ix);
    const all = [this.sponsor, ...signers.filter((s) => !s.publicKey.equals(this.sponsor.publicKey))];
    tx.sign(...all);
    const message = tx.compileMessage();
    const signatures: Record<string, Uint8Array> = {};
    for (const s of tx.signatures) signatures[s.publicKey.toBase58()] = s.signature!;
    const kit = { messageBytes: tx.serializeMessage(), signatures } as unknown as KitTx;
    const res = this.svm.sendTransaction(kit);
    if (res instanceof FailedTransactionMetadata) return { events: [], error: res.toString() + "\n" + res.meta().logs().join("\n") };
    const inner = res.innerInstructions().map((group, index) => ({
      index,
      instructions: group.map((i) => {
        const c = i.instruction();
        return { programIdIndex: c.programIdIndex(), accounts: Array.from(c.accounts()), data: c.data() };
      }),
    }));
    return { events: eventsFromInnerInstructions(inner, message.accountKeys), meta: res };
  }
}
