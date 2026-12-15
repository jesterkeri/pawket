// Setup sends the pockets and the test dollars together, and apart when that is over Solana's size limit. What says so
// is the real LazorKit sender's error, checked here against the SDK itself.
import { Keypair, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { expect, it } from "vitest";
import { isTooLarge } from "../src/lib/wallet/errors";

it("the SDK's error for a transaction over the limit is told from its others, and nothing is sent", async () => {
  const { Paymaster } = await import("@lazorkit/wallet/core");
  const send = async (bytes: number) => {
    const tx = new Transaction({ feePayer: Keypair.generate().publicKey, recentBlockhash: "11111111111111111111111111111111" });
    tx.add(new TransactionInstruction({ programId: SystemProgram.programId, keys: [], data: Buffer.alloc(bytes) }));
    return new Paymaster({ paymasterUrl: "http://127.0.0.1:1" }).signAndSend(tx as never, 1).then(() => null, (e: unknown) => e);
  };
  expect(isTooLarge(await send(1200))).toBe(true);
  expect(isTooLarge(await send(10))).toBe(false);
  expect(isTooLarge(null)).toBe(false);
}, 20_000);
