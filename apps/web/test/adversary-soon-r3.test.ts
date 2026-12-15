// Adversary, coming-soon round 3: the Can I afford this? preview must say it is sample data in every state it
// opens in. Its note lives inside AffordView, which reads useSearchParams under a <Suspense> with no fallback, so
// the server-rendered page (what Next sends before the client takes over, or with scripts off) has no note.
// Here useSearchParams bails out to client rendering exactly as Next does while prerendering a static page.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => {
    throw Object.assign(new Error("Bail out to client-side rendering: useSearchParams()"), { digest: "BAILOUT_TO_CLIENT_SIDE_RENDERING" });
  },
}));
vi.mock("../src/components/shell/AppShell", () => ({ AppShell: ({ children }: { children: unknown }) => children }));

import AffordPage from "../src/app/afford/page";
import BookPage from "../src/app/book/page";

describe("preview note is in the server-rendered page, before the client takes over", () => {
  // CHANGED (15 Dec): Bills and Can I afford this? are real now, so neither says it is a preview; so are Goals, so Book is the control
  it("control: Book (note outside Suspense) carries the note", () => {
    expect(renderToString(createElement(BookPage))).toContain("sample data, not your account");
  });
  it("Can I afford this? is real, so it does not carry the note", () => {
    expect(renderToString(createElement(AffordPage))).not.toContain("sample data, not your account");
  });
});
