import { beforeEach, describe, expect, it, vi } from "vitest";

// A fake Supabase client: only what the data functions call.
const fake = {
  user: { id: "u1" } as { id: string } | null,
  rpc: vi.fn(),
  tables: {} as Record<string, unknown>,
};
vi.mock("../src/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: fake.user }, error: null }) },
    rpc: fake.rpc,
    from: (table: string) => {
      const result = { data: fake.tables[table] ?? null, error: null };
      const q: Record<string, unknown> = {};
      for (const m of ["select", "insert", "update", "upsert", "delete", "eq", "neq", "order"]) q[m] = () => q;
      q.maybeSingle = async () => result;
      q.single = async () => result;
      q.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
      return q;
    },
  }),
}));

import { billFromRow, nextDueDate, saveBill } from "../src/lib/data/bills";
import { limitsFromRows } from "../src/lib/data/book";
import { goalFromRow, saveGoal } from "../src/lib/data/goals";
import type { InvoiceInput } from "../src/lib/mock";
import { type PublicInvoiceRow, getPublicInvoiceRecord, invoiceFromRow, invoiceIdBytes, invoiceTotal, publicInvoiceFromRow, saveInvoice } from "../src/lib/data/invoices";
import { getProfile, profileFromRow, profilePatchToRow, saveProfile } from "../src/lib/data/profile";
import { tagFromRow } from "../src/lib/data/activity-tags";
import { saveWalletAddress } from "../src/lib/data/wallet";

beforeEach(() => {
  fake.user = { id: "u1" };
  fake.tables = {};
  fake.rpc.mockReset();
});

describe("row mapping", () => {
  it("profile: columns become the contract fields, accountant is null unless both parts exist", () => {
    const base = { country: "NG", currency: "NGN", display_name: "Ada", city: "Lagos", funding_order: ["bills", "tax", "goals", "buffer"], split_shares: null, tax_percent: 15, earner: "unsure", accountant_name: null, accountant_email: null, show_local: true, remind_in_march: false, weekly_update: true } as const;
    const p = profileFromRow({ ...base, funding_order: [...base.funding_order] });
    expect(p).toMatchObject({ country: "NG", taxPercentOverride: 15, accountant: null, showLocal: true });
    expect(profileFromRow({ ...base, funding_order: [...base.funding_order], accountant_name: "Tolu", accountant_email: "t@x.ng" }).accountant).toEqual({ name: "Tolu", email: "t@x.ng" });
  });
  it("profile patch only carries the fields it names, and can clear the accountant", () => {
    expect(profilePatchToRow({ showLocal: false })).toEqual({ show_local: false });
    expect(profilePatchToRow({ accountant: null })).toEqual({ accountant_name: null, accountant_email: null });
    expect(profilePatchToRow({ taxPercentOverride: 0 })).toEqual({ tax_percent: 0 });
  });
  it("bill, goal, invoice and tag rows map to camelCase fields", () => {
    expect(billFromRow({ id: "b", name: "Rent", amount: 5, currency: "NGN", repeat: "monthly", due_date: "2026-12-09", priority: 1, kind: "bill", pay_with_card: false, paid_at: null })).toMatchObject({ dueDate: "2026-12-09", payWithCard: false });
    expect(goalFromRow({ id: "g", name: "Laptop", icon: "laptop", target_local: 9, currency: "NGN", due_date: "2027-02-28", start_date: "2026-12-01", lock: "vault", onchain_goal_id: "7" })).toMatchObject({ targetLocal: 9, onchainGoalId: "7", lock: "vault" });
    const inv = invoiceFromRow({ id: "i", number: "INV-0013", client_name: "Okoro", client_email: "a@b.co", line_items: [], currency: "NGN", total: 1, due_date: "2026-12-20", issued_at: null, status: "draft", note: null, reminders: true, last_reminder_at: null });
    expect(inv.client).toEqual({ name: "Okoro", email: "a@b.co" });
    expect(tagFromRow({ signature: "s", what: "Lunch", book_group: "wants", sorted_as: null })).toEqual({ signature: "s", what: "Lunch", group: "wants", sortedAs: null });
  });
  it("book limits: a group with no row has no limit", () => {
    expect(limitsFromRows([{ book_group: "wants", monthly_limit: 80000 }])).toEqual({ needs: null, wants: 80000, culture: null, unexpected: null });
  });
});

describe("pure helpers", () => {
  it("next due date keeps the day, and clamps to the end of a short month", () => {
    expect(nextDueDate("2026-12-09", "monthly")).toBe("2027-01-09");
    expect(nextDueDate("2027-01-31", "monthly")).toBe("2027-02-28");
    expect(nextDueDate("2028-02-29", "yearly")).toBe("2029-02-28");
    expect(nextDueDate("2026-12-09", "one-off")).toBeNull();
  });
  it("invoice id is the uuid's 16 bytes", () => {
    const bytes = invoiceIdBytes("00112233-4455-6677-8899-aabbccddeeff");
    expect(bytes).toHaveLength(16);
    expect(Array.from(bytes.slice(0, 3))).toEqual([0x00, 0x11, 0x22]);
    expect(() => invoiceIdBytes("nope")).toThrow();
  });
  it("invoice total is worked out to the cent", () => {
    expect(invoiceTotal([{ label: "a", qty: 3, unitPrice: 0.1 }, { label: "b", qty: 1, unitPrice: 10 }])).toBe(10.3);
  });
});

describe("public invoice", () => {
  const row: PublicInvoiceRow = { id: "00112233-4455-6677-8899-aabbccddeeff", number: "INV-0001", client_name: "Okoro", line_items: [], currency: "NGN", total: 5, due_date: "2026-12-20", issued_at: null, note: null, status: "waiting", from_name: "Ada", from_city: "Lagos", from_wallet: "W" };
  it("maps waiting to open, cancelled to cancelled, and carries no client email", () => {
    const open = publicInvoiceFromRow({ ...row });
    expect(open.state).toBe("open");
    expect(JSON.stringify(open)).not.toMatch(/email/i);
    expect(publicInvoiceFromRow({ ...row, status: "cancelled" }).state).toBe("cancelled");
  });
  it("a malformed id never reaches the database", async () => {
    expect(await getPublicInvoiceRecord("INV-0013")).toEqual({ ok: true, data: { state: "missing" } });
    expect(fake.rpc).not.toHaveBeenCalled();
  });
  it("no row means missing; a database error is an error, not missing", async () => {
    fake.rpc.mockResolvedValueOnce({ data: [], error: null });
    expect(await getPublicInvoiceRecord(row.id)).toEqual({ ok: true, data: { state: "missing" } });
    fake.rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000" } });
    const r = await getPublicInvoiceRecord(row.id);
    expect(r.ok).toBe(false);
  });
  it("works with no signed-in user", async () => {
    fake.user = null;
    fake.rpc.mockResolvedValueOnce({ data: [row], error: null });
    const r = await getPublicInvoiceRecord(row.id);
    expect(r).toMatchObject({ ok: true, data: { state: "open", number: "INV-0001" } });
  });
});

describe("errors are plain and never a fake success", () => {
  it("signed out", async () => {
    fake.user = null;
    expect(await getProfile()).toEqual({ ok: false, reason: "You're signed out. Sign in again to continue." });
  });
  it("saving nothing", async () => {
    expect(await saveProfile({})).toEqual({ ok: false, reason: "There was nothing to save." });
  });
  it("bad bill, goal, invoice and wallet input are refused before any save", async () => {
    const bill = { name: "Rent", amount: 5, currency: "NGN", repeat: "monthly", dueDate: "2026-12-09", priority: 1 } as const;
    expect((await saveBill({ ...bill, amount: -1 })).ok).toBe(false);
    expect((await saveBill({ ...bill, name: "  " })).ok).toBe(false);
    expect((await saveBill({ ...bill, dueDate: "soon" })).ok).toBe(false);
    expect((await saveGoal({ name: "x", icon: "gift", targetLocal: 0, currency: "NGN", dueDate: "2027-01-01" })).ok).toBe(false);
    const inv: InvoiceInput = { client: { name: "Okoro", email: "a@b.co" }, lineItems: [{ label: "a", qty: 1, unitPrice: 5 }], currency: "NGN", dueDate: "2026-12-20", reminders: true, send: false };
    expect((await saveInvoice({ ...inv, client: { name: "Okoro", email: "nope" } })).ok).toBe(false);
    expect((await saveInvoice({ ...inv, lineItems: [] })).ok).toBe(false);
    expect((await saveInvoice({ ...inv, lineItems: [{ label: "a", qty: 0, unitPrice: 5 }] })).ok).toBe(false);
    expect((await saveWalletAddress("not-an-address")).ok).toBe(false);
  });
  it("a valid bill saves and comes back mapped", async () => {
    fake.tables.bills = { id: "b1", name: "Rent", amount: 5, currency: "NGN", repeat: "monthly", due_date: "2026-12-09", priority: 1, kind: "bill", pay_with_card: false, paid_at: null };
    const r = await saveBill({ name: "Rent", amount: 5, currency: "NGN", repeat: "monthly", dueDate: "2026-12-09", priority: 1 });
    expect(r).toMatchObject({ ok: true, data: { id: "b1", dueDate: "2026-12-09" } });
  });
});
