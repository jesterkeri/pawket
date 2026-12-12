import { Keypair } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PROGRAM_ID } from "@pawket/pockets-client";

const actions = vi.hoisted(() => ({ beginSave: vi.fn(), completeSend: vi.fn(), beginCancel: vi.fn(), completeCancel: vi.fn(), getInvoice: vi.fn(), getInvoices: vi.fn() }));
const wallet = vi.hoisted(() => ({ signAndSend: vi.fn() }));
vi.mock("@/lib/services/invoices/actions", () => actions);
vi.mock("@/lib/wallet", () => wallet);

import { cancelInvoice, saveInvoice } from "@/lib/services/invoices/client";

const owner = Keypair.generate().publicKey.toBase58();
const idBytes = Array.from({ length: 16 }, (_, i) => i + 1);
const input = { client: { name: "H", email: "a@b.co" }, lineItems: [{ label: "W", qty: 1, unitPrice: 5 }], currency: "USD" as const, dueDate: "2026-12-15", reminders: true, send: true };
const inv = { id: "x" };

beforeEach(() => Object.values({ ...actions, ...wallet }).forEach((f) => f.mockReset()));

describe("saveInvoice (browser)", () => {
  it("signs open_invoice with the planned id and amount, then asks the server to confirm", async () => {
    actions.beginSave.mockResolvedValue({ ok: true, data: { kind: "sign", plan: { id: "i1", idBytes, owner, amount: "5000000", op: "open" } } });
    wallet.signAndSend.mockResolvedValue({ ok: true, signature: "s" });
    actions.completeSend.mockResolvedValue({ ok: true, data: inv });
    expect(await saveInvoice(input)).toEqual({ ok: true, invoice: inv });
    const ix = wallet.signAndSend.mock.calls[0][0][0];
    expect(ix.programId.equals(PROGRAM_ID)).toBe(true);
    expect([...ix.data.subarray(8, 24)]).toEqual(idBytes);
    expect(ix.data.readBigUInt64LE(24)).toBe(5_000_000n);
    expect(ix.keys[0].pubkey.toBase58()).toBe(owner);
    expect(actions.completeSend).toHaveBeenCalledWith({ ...input, id: "i1" });
  });

  it("a refused passkey prompt never reaches the confirm step", async () => {
    actions.beginSave.mockResolvedValue({ ok: true, data: { kind: "sign", plan: { id: "i1", idBytes, owner, amount: "5000000", op: "open" } } });
    wallet.signAndSend.mockResolvedValue({ ok: false, reason: "You cancelled." });
    const r = await saveInvoice(input);
    expect(r.ok).toBe(false);
    expect(actions.completeSend).not.toHaveBeenCalled();
  });

  it("op none signs nothing; a saved draft signs nothing", async () => {
    actions.beginSave.mockResolvedValue({ ok: true, data: { kind: "sign", plan: { id: "i1", idBytes, owner, amount: "5000000", op: "none" } } });
    actions.completeSend.mockResolvedValue({ ok: true, data: inv });
    await saveInvoice(input);
    actions.beginSave.mockResolvedValue({ ok: true, data: { kind: "saved", invoice: inv } });
    expect(await saveInvoice({ ...input, send: false })).toEqual({ ok: true, invoice: inv });
    expect(wallet.signAndSend).not.toHaveBeenCalled();
  });

  it("a thrown server action becomes a plain reason", async () => {
    actions.beginSave.mockRejectedValue(new Error("boom"));
    expect(await saveInvoice(input)).toEqual({ ok: false, reason: "We couldn't send the invoice. Nothing was sent." });
  });
});

describe("cancelInvoice (browser)", () => {
  it("signs cancel_invoice, then confirms; a refused prompt leaves the pay link working", async () => {
    actions.beginCancel.mockResolvedValue({ ok: true, data: { owner, idBytes, needsSignature: true } });
    wallet.signAndSend.mockResolvedValue({ ok: false, reason: "You cancelled." });
    const r = await cancelInvoice("i1");
    expect(r.ok).toBe(false);
    expect(actions.completeCancel).not.toHaveBeenCalled();
    wallet.signAndSend.mockResolvedValue({ ok: true, signature: "s" });
    actions.completeCancel.mockResolvedValue({ ok: true, data: { id: "i1" } });
    expect(await cancelInvoice("i1")).toEqual({ ok: true, id: "i1" });
    expect([...wallet.signAndSend.mock.calls[1][0][0].data.subarray(0, 8)]).toHaveLength(8);
  });
});
