// Adversary, coming-soon round 2: the phone tab bar must mark a preview entry "Soon" to sighted people
// whichever tab is active, including when that preview's own tab is the active one.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TabBar } from "../src/components/shell/TabBar";

const tag = (html: string, href: string) => new RegExp(`<a[^>]*href="${href}"[^>]*>.*?</a>`, "s").exec(html)?.[0] ?? "";
// what a sighted person can see: the link's markup without its aria-label attribute
const visual = (a: string) => a.replace(/aria-label="[^"]*"/, "").replace(/<svg.*?<\/svg>/gs, "");

describe("phone tab bar marks Tax visually when Tax is the active tab", () => {
  it.each(["home", "tax"] as const)("active=%s: Tax shows a dot or the word Soon, not only its aria-label", (active) => {
    const a = tag(renderToStaticMarkup(createElement(TabBar, { active })), "/tax");
    expect(a).toMatch(/aria-label="Tax, Soon"/);
    expect(visual(a)).toMatch(/Soon|<span[^>]*aria-hidden/);
  });
});
