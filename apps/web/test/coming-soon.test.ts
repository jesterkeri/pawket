// Book, Your week and Send are previews of sample data for the hackathon: each
// says so at its top, so sample figures are never taken for the account's own.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PreviewNote } from "../src/components/ui/PreviewNote";
import { NAV } from "../src/components/shell/Sidebar";

// CHANGED (soon r3 fix): Afford draws its note in afford/page.tsx now, outside Suspense, so it is in the first HTML
// CHANGED (15 Dec): Tax shows the account's own figures now (services/read/tax.ts), so it is no longer a preview
// CHANGED (15 Dec): Bills and Can I afford this? read the account now (services/read/{bills,afford}.ts)
// CHANGED (15 Dec): Goals are the ones on the network now (services/read/goals.ts)
const PREVIEWS = ["book/page.tsx", "digest/page.tsx", "send/page.tsx"];

describe("screens that are not switched on yet", () => {
  it("the note says it plainly", () => {
    const html = renderToStaticMarkup(createElement(PreviewNote));
    expect(html).toContain("Coming soon");
    expect(html).toContain("sample data, not your account");
  });
  it.each(PREVIEWS)("%s shows the note", (f) => {
    expect(readFileSync(new URL(`../src/app/${f}`, import.meta.url), "utf8")).toContain("<PreviewNote");
  });
  it("the sidebar marks them, and nothing that is real", () => {
    expect(NAV.filter((n) => n.soon).map((n) => n.key).sort()).toEqual(["book", "digest"]);
  });
});
