import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPage from "../src/app/privacy/page";

describe("privacy page", () => {
  const html = renderToStaticMarkup(createElement(PrivacyPage));
  it("says what Pawket keeps, who else sees it and how to delete it", () => {
    for (const h of ["What Pawket keeps", "What Pawket never has", "What is public", "Who else sees what", "Deleting your data"]) {
      expect(html).toContain(h);
    }
    expect(html).toContain("https://github.com/jesterkeri/pawket/issues");
  });
  it("makes no unconditional custody promise while the devnet program can be updated", () => {
    expect(html).toContain("its team can still update its pockets program");
    expect(html).not.toMatch(/never holds your money|can never move|only you can move/i);
  });
});

describe("privacy page is public", () => {
  it("opens signed out (Google's consent screen links to it)", async () => {
    const { isPublicPath } = await import("../src/proxy");
    expect(isPublicPath("/privacy")).toBe(true);
    expect(isPublicPath("/privacy-anything")).toBe(false);
  });
});
