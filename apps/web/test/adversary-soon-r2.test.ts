// Adversary, coming-soon round 2: the phone tab bar must mark a preview entry "Soon" to sighted people
// whichever tab is active, including when that preview's own tab is the active one.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TabBar } from "../src/components/shell/TabBar";

const tag = (html: string, href: string) => new RegExp(`<a[^>]*href="${href}"[^>]*>.*?</a>`, "s").exec(html)?.[0] ?? "";
// what a sighted person can see: the link's markup without its aria-label attribute
const visual = (a: string) => a.replace(/aria-label="[^"]*"/, "").replace(/<svg.*?<\/svg>/gs, "");

// CHANGED (15 Dec): Tax shows the account's own figures now (services/read/tax.ts), so the bar must not mark it Soon
describe("phone tab bar does not mark Tax, whichever tab is active", () => {
  it.each(["home", "tax"] as const)("active=%s: no dot, no word Soon, in what is seen or read out", (active) => {
    const a = tag(renderToStaticMarkup(createElement(TabBar, { active })), "/tax");
    expect(a).toMatch(/aria-label="Tax"/);
    expect(visual(a)).not.toMatch(/Soon|<span[^>]*aria-hidden/);
  });
});
