// CoinGecko's attribution guide (and the hackathon's rules) ask for a credit close to wherever its data is shown.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("CoinGecko credit on Your wallet", () => {
  it("the wallet check shows it", () => {
    const src = readFileSync(new URL("../src/app/wallet/WalletView.tsx", import.meta.url), "utf8");
    expect(src).toContain('<CoinGeckoCredit label="Token and price data by"');
  });
});
