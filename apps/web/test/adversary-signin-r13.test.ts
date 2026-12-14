// Adversary round 13 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md; "Every answer is plain
// English that is true for the person's situation", "Comments describe the code as it is", and the brief's goal: setup
// "that leaves a person with no way forward"). Each test quotes the rule it holds the code to.
import { readFileSync } from "node:fs";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { profilePda } from "@pawket/pockets-client";
import { describe, expect, it, vi } from "vitest";

// The chain as a node answers for a wallet whose profile address already holds lamports (anyone can send some to any
// address): a System-owned account with no data. Everything else is the real code.
const OWNER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const asked = vi.hoisted(() => ({ keys: [] as string[] }));
vi.mock("@solana/web3.js", async (orig) => {
  const real = await orig<typeof import("@solana/web3.js")>();
  class Connection {
    async getAccountInfo(k: import("@solana/web3.js").PublicKey) {
      asked.keys.push(k.toBase58());
      return { data: Buffer.alloc(0), lamports: 890_880, owner: real.SystemProgram.programId, executable: false };
    }
  }
  return { ...real, Connection };
});
vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) } }) }));

describe("setup does not say the network is down when it answered (AGENTS.md: 'Every answer is plain English that is true for the person's situation'; goal: 'leaves a person with no way forward')", () => {
  it("a profile address that holds lamports but no profile is 'no profile yet', not 'We can't reach the network right now'", async () => {
    const { readChainProfile } = await import("../src/lib/services/account/actions");
    const r = await readChainProfile(OWNER);
    // control: the node was asked about this wallet's own profile address, and answered
    expect(asked.keys).toEqual([profilePda(new PublicKey(OWNER))[0].toBase58()]);
    expect(SystemProgram.programId.toBase58()).toBe("11111111111111111111111111111111");
    // Anyone can send lamports to the profile address of a wallet that has no profile yet. Setup then reads that
    // address, finds an account whose data is not a profile, and tells the person the network cannot be reached on
    // every try; the profile is never made, so setup can never finish. The network answered, so the words are untrue.
    expect(r.ok ? "ok" : r.reason).not.toMatch(/can't reach the network/);
  });
});

describe("comments describe the code as it is (AGENTS.md: 'Comments describe the code as it is')", () => {
  it("the setup page does not claim a ?fail=wallet demo error state that nothing reads", () => {
    const page = readFileSync(new URL("../src/app/setup/page.tsx", import.meta.url), "utf8");
    const flow = readFileSync(new URL("../src/app/setup/SetupFlow.tsx", import.meta.url), "utf8");
    const claims = /fail=wallet/.test(page);
    const reads = /searchParams|useSearchParams|\bfail\b/.test(flow.replace(/\/\/.*$/gm, ""));
    expect({ claims, reads }).not.toEqual({ claims: true, reads: false });
  });
});
