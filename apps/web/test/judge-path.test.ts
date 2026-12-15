import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Hero } from "../src/components/home/Hero";
import { getHome } from "../src/lib/mock";
import PrivacyPage from "../src/app/privacy/page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {} }), usePathname: () => "/home", useSearchParams: () => new URLSearchParams() }));

const hero = (data: Awaited<ReturnType<typeof getHome>>) => renderToStaticMarkup(createElement(Hero, { data }));

describe("a new account is told where its sign-up test dollars are", () => {
  it("with nothing received yet, Home links to Your wallet", async () => {
    const html = hero(await getHome({ state: "new" }));
    expect(html).toContain("Looking for your sign-up test dollars?");
    expect(html).toContain('href="/wallet"');
  });
  it("once money has come, with pockets full or emptied again, the line is gone", async () => {
    const ready = await getHome({ state: "ready" });
    expect(hero(ready)).not.toContain("sign-up test dollars");
    expect(hero({ ...ready, availableUsdc: 0, availableLocal: 0, setAsideUsdc: 0, setAsideLocal: 0 })).not.toContain("sign-up test dollars");
  });
});

describe("privacy page names who pays a wallet's fees", () => {
  const text = renderToStaticMarkup(createElement(PrivacyPage)).replace(/\s+/g, " ");
  it("Pawket, not LazorKit's service", () => {
    expect(text).toContain("Pawket itself pays the network fees of your wallet&#x27;s transactions");
    expect(text).not.toMatch(/LazorKit, whose passkey wallet/);
  });
});
