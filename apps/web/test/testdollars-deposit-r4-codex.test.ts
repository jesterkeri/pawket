// Codex deposit round 4: conformance tests for its two findings.
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lazorkitVault, walletFundable } from "../src/lib/testdollars/chain";
import { LAZORKIT_PROGRAM, LAZORKIT_WALLET_ACCOUNT } from "../src/lib/testdollars/config";
import { defaultDeps, settleDeps } from "../src/lib/testdollars/deps";

const walletAccount = { owner: LAZORKIT_PROGRAM, data: Buffer.from([LAZORKIT_WALLET_ACCOUNT, 1, 2]), executable: false, lamports: 1, rentEpoch: 0 };
const programOwned = { owner: Keypair.generate().publicKey, data: Buffer.alloc(0), executable: false, lamports: 1, rentEpoch: 0 };

/** A node whose reads answer at given slots: the wallet at `walletSlot`, the vault at `vaultSlot` showing `vault`. */
function node(walletSlot: number, vaultSlot: number, vault: unknown) {
  const asked: { address: string; minContextSlot?: number }[] = [];
  const wallet = Keypair.generate().publicKey;
  const conn = {
    getAccountInfoAndContext: async (address: PublicKey, cfg: unknown) => {
      const minContextSlot = typeof cfg === "object" && cfg !== null ? (cfg as { minContextSlot?: number }).minContextSlot : undefined;
      asked.push({ address: address.toBase58(), minContextSlot });
      if (address.equals(wallet)) return { context: { slot: walletSlot }, value: walletAccount };
      if (address.equals(lazorkitVault(wallet))) return { context: { slot: vaultSlot }, value: vault };
      throw new Error("unexpected read");
    },
  } as unknown as Connection;
  return { conn, wallet, asked };
}

describe("A vault read older than the wallet proof cannot authorize a link or sign-up grant", () => {
  it("a vault missing at an older slot than the wallet is no answer, not 'fundable'", async () => {
    const n = node(100, 90, null);
    await expect(walletFundable(n.conn, n.wallet)).rejects.toThrow(/older/);
  });
  it("the vault is asked for at a slot no older than the wallet's", async () => {
    const n = node(100, 100, null);
    expect(await walletFundable(n.conn, n.wallet)).toBe(true);
    expect(n.asked[1]).toMatchObject({ address: lazorkitVault(n.wallet).toBase58(), minContextSlot: 100 });
  });
  it("a vault another program owns, read at the wallet's slot or newer, is not fundable", async () => {
    const n = node(100, 101, programOwned);
    expect(await walletFundable(n.conn, n.wallet)).toBe(false);
    expect(SystemProgram.programId.equals(programOwned.owner)).toBe(false);
  });
});

describe("A proven relink settles its expired sign-up reservation while new mints are disabled", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("settling needs only the database and the RPC: no mint key, no devnet switch", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    vi.stubEnv("PAWKET_SOLANA_CLUSTER", "");
    vi.stubEnv("TEST_DOLLAR_MINT_AUTHORITY_SECRET", "");
    expect(defaultDeps()).toBeNull();
    const d = settleDeps();
    expect(d).not.toBeNull();
    expect(Object.keys(d!).sort()).toEqual(["chain", "store"]);
  });
  it("the link route settles with those, not with the minting deps", async () => {
    const src = await import("node:fs").then((fs) => fs.readFileSync(new URL("../src/lib/walletlink/server.ts", import.meta.url), "utf8"));
    expect(src).toContain("settleDeps(start)");
    expect(src).not.toContain("defaultDeps(");
  });
});
