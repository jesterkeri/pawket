// CoinGecko's attribution guide (and the hackathon's rules) ask for a credit close to wherever its data is shown.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoinGeckoCredit } from "../src/components/ui/CoinGeckoCredit";

const SHOWN = ["app/activity/ActivityView.tsx", "app/invoices/InvoicesView.tsx", "app/invoices/new/NewInvoice.tsx", "app/pay/[id]/PayView.tsx", "components/home/Notifications.tsx"];

describe("CoinGecko credit", () => {
  it("names CoinGecko and links to it", () => {
    const html = renderToStaticMarkup(createElement(CoinGeckoCredit));
    expect(html).toContain("Price data by");
    expect(html).toMatch(/<a href="https:\/\/www\.coingecko\.com"[^>]*>CoinGecko<\/a>/);
  });
  it.each(SHOWN)("%s shows it", (f) => {
    expect(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8")).toContain("<CoinGeckoCredit");
  });
});
