import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Codex sign-in round 2, P3 (src/lib/demo/AGENTS.md: "Comments describe the code as it is"): the Receive sheet's source
// and its visible directions name the same settlement asset, Pawket's devnet test dollar.
describe("the Receive sheet names one settlement asset", () => {
  const src = readFileSync(new URL("../src/components/receive/ReceiveSheet.tsx", import.meta.url), "utf8");
  it("control: the visible directions say test dollars on devnet", () => {
    expect(src).toContain("Takes Pawket test dollars and SOL on Solana devnet.");
  });
  it("no comment says everything settles as USDC today", () => {
    expect(src).not.toMatch(/Everything settles as USDC/);
  });
});
