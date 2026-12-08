// Adversary round 25: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { describe, expect, it } from "vitest";
import {
  EVENT_IX_TAG, MAX_GOALS, PROGRAM_ID, createGoal, decodeEventData, eventAuthorityPda, eventFromInstruction, eventsFromInnerInstructions,
  initProfile, openInvoice, payInvoice, setTargets,
} from "../src/index";
import { Chain, USDC } from "./harness";

describe("the largest real event (PaymentSplit naming 16 goals, with an invoice), as an RPC returns it", () => {
  const chain = new Chain();
  const owner = Keypair.generate();
  const payer = Keypair.generate();
  const payerToken = chain.tokenAccount(payer.publicKey, 1_000n * USDC);
  chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [0, 0, 10000, 0], order: [0, 1, 2, 3] }), [owner]);
  for (let id = 0; id < MAX_GOALS; id++) {
    chain.send(createGoal({ payer: chain.sponsor.publicKey, owner: owner.publicKey, goalId: id, target: 10n, unlockAt: 0n }), [owner]);
  }
  const id = Uint8Array.from({ length: 16 }, (_, i) => 255 - i);
  chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id, amount: 160n }), [owner]);
  const { meta } = chain.send(
    payInvoice({
      payer: payer.publicKey, payerToken, profileOwner: owner.publicKey, cluster: "devnet", id, amount: 160n,
      goalIds: Array.from({ length: MAX_GOALS }, (_, i) => i),
    }),
    [payer],
  );
  const raw = meta
    .innerInstructions()
    .flatMap((g) => g.map((i) => i.instruction().data()))
    .filter((d) => EVENT_IX_TAG.every((b, i) => d[i] === b));
  const authority = eventAuthorityPda()[0];
  const keys = [PROGRAM_ID, authority];

  it("is 341 bytes and 16 fills long (the size the cap in events.ts is computed from)", () => {
    expect(raw).toHaveLength(1);
    expect(raw[0]!.length).toBe(341);
    const ev = decodeEventData(raw[0]!);
    expect(ev.name === "PaymentSplit" && ev.goalFills.length).toBe(16);
  });

  it("eventsFromInnerInstructions (base58 text, as RPC JSON) does not skip it", () => {
    const inner = [{ index: 0, instructions: [{ programIdIndex: 0, accounts: [1], data: bs58.encode(raw[0]!) }] }];
    expect(eventsFromInnerInstructions(inner, keys)).toHaveLength(1);
  });

  // README Exports: "Event data is a Uint8Array, a Buffer, a plain list of byte values or (in RPC JSON) base58 text",
  // said of eventFromInstruction and decodeEventData as well as eventsFromInnerInstructions.
  it("eventFromInstruction takes the same base58 text (README), instead of answering null for a genuine event", () => {
    const text = bs58.encode(raw[0]!);
    expect(eventFromInstruction({ programId: PROGRAM_ID, accounts: [authority], data: text as unknown as Uint8Array })?.name).toBe("PaymentSplit");
  });

  it("decodeEventData takes the same base58 text (README)", () => {
    expect(decodeEventData(bs58.encode(raw[0]!) as unknown as Uint8Array).name).toBe("PaymentSplit");
  });
});

// README: "argument objects of any ordinary shape" are accepted. A builder reads only the fields it takes, so a field it
// does not take (here the sponsor `payer`, which setTargets has no use for) cannot make a valid call fail.
describe("a field the builder does not take cannot refuse a valid call", () => {
  const owner = Keypair.generate().publicKey;
  it("setTargets with an unused payer of null (no sponsor) builds", () => {
    expect(() => setTargets({ owner, bills: 1n, buffer: 2n, payer: null } as never)).not.toThrow();
  });
});
