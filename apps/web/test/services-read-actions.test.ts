import { beforeEach, describe, expect, it, vi } from "vitest";

const saveSortedAs = vi.fn();
vi.mock("../src/lib/data/activity-tags", () => ({ saveSortedAs: (...a: unknown[]) => saveSortedAs(...a) }));
vi.mock("../src/lib/services/read/deps", () => ({ realDeps: () => ({}) }));

import { sortPayment } from "../src/lib/services/read/actions";
import type { Transaction } from "../src/lib/mock";

const SIG = "5".repeat(88);
const t = { id: `${SIG}:0`, direction: "in", counterparty: "x", detail: "Sent straight to your address", at: "2026-12-06T00:00:00Z", amountUsdc: 80, localAtTime: 1, rateSource: "CoinGecko", txUrl: "", rateAtTime: 1, unsorted: true } as Transaction;

beforeEach(() => saveSortedAs.mockReset());

describe("sortPayment", () => {
  it("stores the kind against the transaction signature and returns the sorted payment", async () => {
    saveSortedAs.mockResolvedValue({ ok: true, data: {} });
    const r = await sortPayment(t, "refund");
    expect(saveSortedAs).toHaveBeenCalledWith(SIG, "refund");
    expect(r).toMatchObject({ ok: true, tx: { unsorted: false, sortedAs: "refund", detail: "A refund" } });
  });
  it("passes on the reason when saving fails", async () => {
    saveSortedAs.mockResolvedValue({ ok: false, reason: "You're signed out. Sign in again to continue." });
    expect(await sortPayment(t, "work")).toEqual({ ok: false, reason: "You're signed out. Sign in again to continue." });
  });
  it("refuses a bad kind or an id that is not a transaction, without saving", async () => {
    for (const r of [await sortPayment(t, "gift" as never), await sortPayment(t, "toString" as never), await sortPayment({ ...t, id: "act_22" }, "work")]) {
      expect(r.ok).toBe(false);
    }
    expect(saveSortedAs).not.toHaveBeenCalled();
  });
});
