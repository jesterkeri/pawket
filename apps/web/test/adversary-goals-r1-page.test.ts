// Adversary pass r1 on Goals (13566e): the page as first drawn when it is opened by the + menu ("/goals?add=1"), before
// its numbers have loaded. Rendered on the server with the sheet drawn inline (the real one waits for the browser).
import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("add=1") }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: ReactNode; href: string }) => createElement("a", { href }, children) }));
vi.mock("@/lib/services/read", () => ({ getGoals: () => new Promise(() => {}) }));
vi.mock("@/lib/services/goals", () => ({ moveIn: async () => ({ ok: true }), moveOut: async () => ({ ok: true }), removeGoal: async () => ({ ok: true }), saveGoal: async () => ({ ok: true }) }));
vi.mock("@/components/ui/Sheet", () => ({ Sheet: ({ open, title, children }: { open: boolean; title: string; children: ReactNode }) => (open ? createElement("div", { role: "dialog", "aria-label": title }, children) : null) }));

import { GoalsPanel } from "../src/app/goals/GoalsView";

describe("Add a goal opened from the + menu", () => {
  it("is not offered before the page knows today's rate and the account's currency", () => {
    const html = renderToString(createElement(GoalsPanel));
    // the page is still loading its numbers ...
    expect(html).toContain("Loading your goals");
    // ... so a price typed now would be turned into USDC at a rate nobody has read yet
    expect(html.includes('id="goal-target"')).toBe(false);
  });
});
