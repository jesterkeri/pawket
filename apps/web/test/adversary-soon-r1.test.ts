// Adversary, coming-soon round 1: navigation must mark every preview as "Soon" on phones too.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MoneyHeader } from "../src/components/shell/MoneyHeader";
import { TabBar } from "../src/components/shell/TabBar";

// the phone Money switcher: <a href="/bills" ...>Bills</a> etc.
const link = (html: string, href: string) => new RegExp(`<a[^>]*href="${href}"[^>]*>(.*?)</a>`, "s").exec(html)?.[1] ?? "";

describe("phone navigation marks previews as Soon", () => {
  const money = renderToStaticMarkup(createElement(MoneyHeader, { active: "activity" }));
  // CHANGED (Claude, after the fix): /yield moved here from the live list. Yield is sample data with its actions
  // switched off (lib/features.ts "yield": "locked"), so it is a preview too.
  // CHANGED (15 Dec): Bills reads the account now (services/read/bills.ts), so it is no longer a preview
  // CHANGED (15 Dec): Goals are the ones on the network now (services/read/goals.ts)
  it.each(["/book", "/yield"])("Money switcher marks %s", (href) => {
    expect(link(money, href)).toContain("Soon");
  });
  it.each(["/activity", "/split", "/bills", "/goals"])("Money switcher does not mark live %s", (href) => {
    expect(link(money, href)).not.toContain("Soon");
  });

  const tabs = renderToStaticMarkup(createElement(TabBar, { active: "home" }));
  it("phone tab bar marks none of its tabs: Home, Invoices, Tax and Me are all real", () => {
    // CHANGED (Claude, after the fix): an inactive phone tab shows only its icon, so the marker is a dot plus the
    // link's accessible name; the check reads the whole <a> tag, its aria-label included.
    const tag = (href: string) => new RegExp(`<a[^>]*href="${href}"[^>]*>.*?</a>`, "s").exec(tabs)?.[0] ?? "";
    // CHANGED (15 Dec): Tax shows the account's own figures now (services/read/tax.ts), so it is no longer a preview
    expect(tag("/tax")).toMatch(/aria-label="Tax"/);
    expect(tag("/home")).not.toMatch(/soon/i);
    expect(tag("/invoices")).not.toMatch(/soon/i);
    expect(tag("/me")).not.toMatch(/soon/i);
  });
});
