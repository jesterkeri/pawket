import { beforeEach, describe, expect, it, vi } from "vitest";

// The bell keeps one account's Home read for a minute between pages (components/shell/PageBell.tsx). On a shared
// browser it must never tell one account another's payments, invoices or alerts.
const st = vi.hoisted(() => ({ who: "ada" as string | null, switchTo: null as string | null, reads: [] as string[] }));
vi.mock("@/lib/services/account/actions", () => ({ accountId: async () => ({ id: st.who }) }));
vi.mock("@/lib/services/read", () => ({
  getHome: async () => {
    const reader = st.who!;
    st.reads.push(reader);
    if (st.switchTo) st.who = st.switchTo; // another tab signs in while this read runs
    return { user: { firstName: reader } };
  },
}));

const { ownHome } = await import("../src/components/shell/PageBell");

beforeEach(() => {
  st.who = "ada";
  st.switchTo = null;
  st.reads = [];
});

describe("the updates bell's account", () => {
  it("reuses a read only for the same account", async () => {
    expect((await ownHome())?.user.firstName).toBe("ada");
    expect((await ownHome())?.user.firstName).toBe("ada");
    st.who = "bea";
    expect((await ownHome())?.user.firstName).toBe("bea");
    expect(st.reads).toEqual(["ada", "bea"]);
  });

  it("drops a read when the account changed while it ran, and reads again for the new one", async () => {
    st.who = "cy";
    st.switchTo = "dee";
    expect(await ownHome()).toBeNull();
    st.switchTo = null;
    expect((await ownHome())?.user.firstName).toBe("dee");
  });

  it("shows nothing for a signed-out browser", async () => {
    st.who = null;
    expect(await ownHome()).toBeNull();
  });
});
