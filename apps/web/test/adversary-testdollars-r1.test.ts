// Adversary round 1 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rpcChain } from "../src/lib/testdollars/chain";
import { grantSignup } from "../src/lib/testdollars/grant";
import { storeOver } from "../src/lib/testdollars/store";
import { Rig, addUser, clearDb, freshDb, newWallet, pgRpc } from "./testdollars-env";

const web3 = vi.hoisted(() => ({ confirm: null as null | (() => Promise<unknown>) }));
vi.mock("@solana/web3.js", async (orig) => {
  const real = await orig<typeof import("@solana/web3.js")>();
  class FakeConnection {
    async getLatestBlockhash() { return { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 10 }; }
    async sendRawTransaction() { return "sig"; }
    async confirmTransaction() { return web3.confirm!(); }
    // chain.ts polls the signature's status: report the same outcome confirm() would
    async getSignatureStatuses() {
      const r = (await web3.confirm!()) as { value: { err: unknown } };
      return { value: [{ confirmationStatus: "confirmed", err: r.value.err }] };
    }
    async getBlockHeight() { return 0; }
    async getGenesisHash() { return "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"; }
  }
  return { ...real, Connection: FakeConnection };
});

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.restoreAllMocks(); });

describe("sign-up grant: once ever", () => {
  it("deleting the account and creating a new one with the same wallet does not earn a second grant", async () => {
    const wallet = newWallet();
    const first = await addUser(db, wallet);
    expect((await grantSignup(rig.deps(), first)).ok).toBe(true);
    await db.query("delete from auth.users where id = $1", [first]);
    const second = await addUser(db, wallet);
    const r = await grantSignup(rig.deps(), second);
    expect(r.ok).toBe(false);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
  });
});

describe("a failure before sending can be asked for again", () => {
  it("the database committing a reservation but the answer being lost does not burn the grant", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const real = pgRpc(db);
    let lose = true;
    const flaky = async (fn: string, args: Record<string, unknown>) => {
      const out = await real(fn, args);
      if (fn === "claim_signup_grant" && lose) { lose = false; throw new Error("timeout after write"); }
      return out;
    };
    const first = await grantSignup({ ...rig.deps(), store: storeOver(flaky) }, user);
    expect(first.ok).toBe(false);
    expect(rig.sends).toBe(0); // nothing was sent, so the user must be able to try again
    const retry = await grantSignup(rig.deps(), user);
    expect(retry.ok).toBe(true);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
  });

  it("a transaction that ran and failed on chain (certainly no mint) can be asked for again", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    web3.confirm = async () => ({ value: { err: { InstructionError: [1, "Custom"] } } });
    const deps = { ...rig.deps(), chain: rpcChain("http://unused.invalid") };
    expect((await grantSignup(deps, user)).ok).toBe(false);
    const retry = await grantSignup(rig.deps(), user);
    expect(retry.ok).toBe(true);
  });
});
