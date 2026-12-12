// Adversary round 16 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "Every answer is plain
// English that is true for the person's situation"; the brief's goals: "a message or label that is untrue for the
// person's situation" and "a signed-out browser reaching a signed-in page or action"). Each test quotes the rule it
// holds the code to.
import { PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

// Who is signed in, and what the node is asked, are set per test. Everything else is the real code.
const st = vi.hoisted(() => ({ user: null as null | { id: string }, asked: [] as string[] }));
vi.mock("@solana/web3.js", async (orig) => {
  const real = await orig<typeof import("@solana/web3.js")>();
  class Connection {
    async getAccountInfo(k: import("@solana/web3.js").PublicKey) {
      st.asked.push(k.toBase58());
      return null;
    }
  }
  return { ...real, Connection };
});
vi.mock("../src/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: {
      getUser: async () =>
        st.user
          ? { data: { user: st.user }, error: null }
          : { data: { user: null }, error: { name: "AuthSessionMissingError", status: 400, message: "Auth session missing!" } },
    },
  }),
}));

type Node = { props?: Record<string, unknown> };
/** Every string in a React element tree, in reading order (function components are not run). */
function text(node: unknown): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  return text((node as Node).props?.children);
}
function find(node: unknown, pred: (n: Node) => boolean): Node | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = find(n, pred);
      if (f) return f;
    }
    return null;
  }
  if (!node || typeof node !== "object") return null;
  const n = node as Node;
  if (n.props && pred(n)) return n;
  return n.props ? find(n.props.children, pred) : null;
}

describe("setup's pocket order step says only what is true (AGENTS.md: 'Every answer is plain English that is true for the person's situation')", () => {
  it("does not tell the person their next payment fills the pockets in the order they choose, when the order is only how pockets are listed", async () => {
    const { OrderContent } = await import("../src/components/pockets/OrderList");
    const tree = OrderContent({ order: ["goals", "bills", "tax", "buffer"], onChange: () => {} });
    const line = find(tree, (n) => n.props?.["aria-live"] === "polite");
    expect(line).not.toBeNull();
    const words = text(line);
    // control: the line names the first pocket they chose
    expect(words).toContain("Goals");
    // The pockets program splits every payment by share and never by order ("each pocket takes its share independently,
    // so the order never changes a split", programs/pockets/src/state.rs; the Split page says "this order doesn't change
    // the split. It's how your pockets are listed", and setup's own step line says "This is the order you'll see them
    // in"). This line, under the same list, says the next payment "fills Goals first, then Bills, ...": untrue for
    // every person who reaches the step, and it contradicts the line above it on the same screen.
    expect(words).not.toMatch(/fills\b/i);
    expect(words).not.toMatch(/\bfirst, then\b/i);
  });
});

describe("a signed-out browser cannot use setup's server actions (goal: 'a signed-out browser reaching a signed-in page or action')", () => {
  const OWNER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";

  it("control: a signed-in person's chain read asks the node", async () => {
    st.user = { id: "u1" };
    st.asked = [];
    const { readChainProfile } = await import("../src/lib/services/account/actions");
    const r = await readChainProfile(OWNER);
    expect(r.ok).toBe(true);
    expect(st.asked).toHaveLength(1);
  });

  it("readChainProfile, a server action any browser can call by its id, does not read the network for someone Supabase says is signed out", async () => {
    st.user = null;
    st.asked = [];
    const { readChainProfile, loadAccount } = await import("../src/lib/services/account/actions");
    // control: the account's own stored data is refused to a signed-out caller, as the rule expects of every action
    const own = await loadAccount();
    expect(own.ok).toBe(false);
    // Server actions are public POST endpoints (their ids are in the page's script files); the proxy guards pages,
    // not actions, so each action has to check the session itself. This one does not: it answers a signed-out caller
    // from the paid RPC (SOLANA_RPC_URL) for any address they name, up to 12 s a call.
    const r = await readChainProfile(OWNER);
    expect(st.asked).toEqual([]);
    expect(r.ok).toBe(false);
    expect(new PublicKey(OWNER).toBase58()).toBe(OWNER);
  });
});

describe("a demo account request reaches nothing before its limits are checked (AGENTS.md: 'nothing reaches Supabase before the limits are checked')", () => {
  it("a request the per-network limit refuses has not already called the database to remove abandoned users", async () => {
    const { createDemoAccount } = await import("../src/lib/demo/account");
    const events: string[] = [];
    const store = {
      takeSlot: async () => {
        events.push("limit check starts");
        await new Promise((r) => setTimeout(r, 10));
        events.push("limit check answers");
        return { outcome: "client" as const, retryAfter: 600 };
      },
      createUser: async () => "00000000-0000-4000-8000-000000000000",
      setUser: async () => {},
      deleteUser: async () => {},
      reap: async () => {
        events.push("reap called");
        return 0;
      },
    };
    const r = await createDemoAccount(store, "198.51.100.9");
    // control: the limit refused it, so no account was made
    expect(r.ok).toBe(false);
    expect(events).toContain("limit check answers");
    // The spec says the session proxy is kept off this route "so nothing reaches Supabase before the limits are
    // checked". createDemoAccount calls store.reap() (a database call, demo_reap, which scans and deletes in
    // auth.users) first of all, in the same tick as the limit check, so every request, including ones the limits are
    // about to refuse, costs the database an extra call before they are checked.
    // CHANGED with the fix: a request the limits refuse never calls reap at all (stricter than "after the answer"),
    // and one they allow still does
    expect(events).not.toContain("reap called");
    const allowed: string[] = [];
    await createDemoAccount({ ...store, takeSlot: async () => (allowed.push("limit check answers"), { outcome: "ok" as const, slot: 1 }), reap: async () => (allowed.push("reap called"), 0) }, "198.51.100.9");
    expect(allowed).toEqual(["limit check answers", "reap called"]);
  });
});
