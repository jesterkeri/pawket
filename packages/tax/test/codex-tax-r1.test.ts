// Codex tax review round 1 (REVISE, 9 findings). One block per finding, named as the review named its conformance test.
import { describe, expect, it } from "vitest";
import { cbn, mkt } from "./helpers";
import { estimate, getRules, stampDutyNotice } from "../src";
import type { Account, EstimateInput, EstimateResult, LedgerEntry, Rules } from "../src";

const acct: Account = { id: "a1", label: "Main", lastSyncedAt: "2026-12-01T06:00:00Z", coverageFrom: "2025-01-01T00:00:00Z", gaps: [] };

function inc(id: string, over: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    id, accountId: "a1", txHash: `tx-${id}`, transferIndex: 0, occurredAt: "2026-05-10T10:00:00Z", direction: "in", kind: "income",
    asset: "USDC", amount: "100", fx: { statutory: cbn("1500", "2026-05-10"), economic: null }, ...over,
  };
}
function input(entries: LedgerEntry[], over: Partial<EstimateInput> = {}): EstimateInput {
  return {
    country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries, accounts: [acct],
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } }, ...over,
  };
}
const ok = (r: EstimateResult) => {
  if (r.status !== "ok") throw new Error(r.reasons.join("; "));
  return r;
};
const why = (r: EstimateResult) => (r.status === "refused" ? r.reasons.join("\n") : "");

describe("F1 transfer identity", () => {
  it("distinct_same_amount_transfer_instructions_are_not_merged_and_repeated_instruction_is_refused", () => {
    // Two transfers of 100 USDC in one transaction, at positions 0 and 1: two payments.
    const two = ok(estimate(input([inc("a", { txHash: "sig" }), inc("b", { txHash: "sig", transferIndex: 1 })])));
    expect(two.incomeLines.map((l) => [l.txHash, l.transferIndex])).toEqual([["sig", 0], ["sig", 1]]);
    expect(two.grossIncomeNgn).toBe("300000.00");
    // The same position listed twice is refused, whatever the entry ids.
    expect(why(estimate(input([inc("a", { txHash: "sig" }), inc("b", { txHash: "sig" })])))).toContain("listed twice");
  });
  it("refuses two records of one transfer that disagree on the amount, the asset or the account", () => {
    expect(why(estimate(input([inc("a", { txHash: "sig" }), inc("b", { txHash: "sig", amount: "90" })])))).toContain("disagree");
    const two = { ...acct, id: "a2", label: "Second" };
    // Same transfer received in two accounts: a transfer has one receiver.
    const r = estimate(input([inc("a", { txHash: "sig" }), inc("b", { txHash: "sig", accountId: "a2" })], { accounts: [acct, two] }));
    expect(why(r)).toContain("listed twice");
  });
  it("a transfer between two linked accounts is one out entry and one in entry for the same transfer", () => {
    const two = { ...acct, id: "a2", label: "Second" };
    const r = estimate(
      input([inc("a", { txHash: "sig", kind: "own_transfer", direction: "out" }), inc("b", { txHash: "sig", accountId: "a2", kind: "own_transfer" })], {
        accounts: [acct, two],
      }),
    );
    expect(ok(r).grossIncomeNgn).toBe("0.00");
  });
  it("refuses an entry without a whole-number transferIndex", () => {
    for (const bad of [undefined, -1, 1.5, "0", Number.NaN]) {
      expect(why(estimate(input([inc("a", { transferIndex: bad as never })])))).toContain("has no transferIndex");
    }
  });
});

describe("F2 rules cannot be changed by a caller", () => {
  it("mutating_returned_rules_does_not_change_subsequent_estimates", () => {
    const before = ok(estimate(input([inc("a", { amount: "10000" })])));
    const r = getRules("NG", 2026) as unknown as Rules;
    expect(() => {
      r.pit.bands[1]!.rate = "0.99";
    }).toThrow(TypeError);
    expect(() => {
      r.currency = "USD";
    }).toThrow(TypeError);
    expect(() => {
      (r.notModelled as unknown[]).push({});
    }).toThrow(TypeError);
    const after = ok(estimate(input([inc("a", { amount: "10000" })])));
    expect(after.totalTaxNgn).toBe(before.totalTaxNgn);
    expect(getRules("NG", 2026)!.pit.bands[1]!.rate).not.toBe("0.99");
  });
  it("an override built from the registry rules is a copy and leaves the registry alone", () => {
    const copy = structuredClone(getRules("NG", 2026)) as unknown as Rules;
    copy.pit.bands[1]!.rate = "0.5";
    estimate(input([inc("a")]), copy);
    expect(getRules("NG", 2026)!.pit.bands[1]!.rate).not.toBe("0.5");
  });
  it("does not find rules through inherited names", () => {
    expect(getRules("constructor", Number.NaN)).toBeNull();
    expect(getRules("__proto__" as string, 0)).toBeNull();
  });
});

describe("F3 every field is checked, whatever the entry's inclusion", () => {
  it("malformed_excluded_entry_label_and_declaration_note_are_refused_by_field", () => {
    // An outgoing entry and an entry from last year never count, but their fields are still checked.
    const out = inc("o", { direction: "out", kind: "cashout", amount: "1e5" });
    const old = inc("p", { occurredAt: "2025-05-10T10:00:00Z", asset: "" });
    const r = why(estimate(input([out, old])));
    expect(r).toContain("Entry o: amount is not a plain decimal");
    expect(r).toContain("Entry p has no asset");
    expect(why(estimate(input([], { accounts: [{ ...acct, label: 7 as never }] })))).toContain("Account 1 has no label");
    const note = { allIncomeInLinkedAccounts: false, otherIncomeNgn: "100", otherIncomeNote: 12 } as never;
    expect(why(estimate(input([], { profile: { incomeScope: note } })))).toContain("note on income from elsewhere");
  });
  it("a blank note means no note, and the default label is used", () => {
    const scope = { allIncomeInLinkedAccounts: false as const, otherIncomeNgn: "100", otherIncomeNote: "  " };
    expect(ok(estimate(input([], { profile: { incomeScope: scope } }))).declaredIncomeLines[0]!.label).toBe("Other income declared by you");
  });
  it("tells an invalid amount from an invalid rate", () => {
    expect(why(estimate(input([inc("a", { amount: "1.0000001" })])))).toContain("Entry a: amount is not a plain decimal with at most 6 decimal places.");
    expect(why(estimate(input([inc("a", { fx: { statutory: cbn("abc", "2026-05-10"), economic: null } })])))).toContain(
      "Entry a: the official naira rate is not a valid number.",
    );
    expect(why(estimate(input([inc("a", { fx: { statutory: cbn("0", "2026-05-10"), economic: null } })])))).toContain(
      "Entry a: the official naira rate is zero.",
    );
  });
  it("a present but malformed official quote is called malformed, not missing", () => {
    for (const bad of [0, "", false]) {
      const r = why(estimate(input([inc("a", { fx: { statutory: bad as never, economic: null } })])));
      expect(r).toContain("is malformed");
      expect(r).not.toContain("has no official naira rate");
    }
    expect(why(estimate(input([inc("a", { fx: { statutory: null, economic: null } })])))).toContain("has no official naira rate");
  });
});

describe("F4 the result says what history it covers", () => {
  it("open_year_estimate_exposes_and_proves_history_through_its_cutoff", () => {
    const later = { ...acct, id: "a2", label: "Second", lastSyncedAt: "2026-12-01T09:00:00Z" };
    const r = ok(estimate(input([inc("a")], { accounts: [later, acct] })));
    // The oldest sync, as written, is where proven history ends.
    expect(r.historyComplete).toEqual({ from: "2026-01-01T00:00:00+01:00", until: "2026-12-01T06:00:00Z", wholeYear: false });
    const note = r.informational.find((n) => n.kind === "history_cutoff");
    expect(note?.message).toContain("2026-12-01T06:00:00Z");
    // Income after the oldest sync is refused, never silently left out.
    const after = inc("b", { occurredAt: "2026-12-01T07:00:00Z", fx: { statutory: cbn("1500", "2026-12-01"), economic: null } });
    expect(why(estimate(input([after], { accounts: [later, acct] })))).toContain("after account");
  });
  it("income on a later-synced account after the oldest sync waits for the next snapshot, and the note counts it", () => {
    const later = { ...acct, id: "a2", label: "Second", lastSyncedAt: "2026-12-01T09:00:00Z" };
    const e = inc("b", { accountId: "a2", occurredAt: "2026-12-01T08:00:00Z", fx: { statutory: cbn("1500", "2026-12-01", { retrievedAt: "2026-12-01T08:30:00Z" }), economic: null } });
    const r = ok(estimate(input([inc("a"), e], { accounts: [acct, later] })));
    expect(r.incomeLines.map((l) => l.entryId)).toEqual(["a"]);
    expect(r.informational.find((n) => n.kind === "history_cutoff")?.message).toContain("1 later payment is not included yet.");
  });
  it("a closed year synced past its end covers the whole year", () => {
    const synced = { ...acct, lastSyncedAt: "2027-01-02T06:00:00Z" };
    const r = ok(estimate(input([inc("a")], { asOf: "2027-01-02T12:00:00Z", accounts: [synced] })));
    expect(r.historyComplete).toEqual({ from: "2026-01-01T00:00:00+01:00", until: "2027-01-01T00:00:00+01:00", wholeYear: true });
    expect(r.informational.some((n) => n.kind === "history_cutoff")).toBe(false);
  });
  it("staleAfterHours has a hard upper bound", () => {
    expect(estimate(input([], { staleAfterHours: 72 })).status).toBe("ok");
    for (const h of [72.000001, 1e7, Number.POSITIVE_INFINITY, "24" as never]) {
      expect(why(estimate(input([], { staleAfterHours: h })))).toContain("at most 72 hours");
    }
  });
});

describe("F5 market figures can be recomputed", () => {
  it("economic_value_and_gap_recompute_from_returned_exact_market_rate", () => {
    const e = inc("a", { amount: "3", fx: { statutory: cbn("1500", "2026-05-10"), economic: mkt("1612.345", "2026-05-10") } });
    const line = ok(estimate(input([e]))).incomeLines[0]!;
    expect(line.economicQuote?.ngnPerUnit).toBe("1612.345");
    // 3 x 1612.345 = 4837.035, half up to kobo; gap (1612.345 - 1500) / 1500 = 7.49%.
    expect(line.economicNgnValue).toBe("4837.04");
    expect(line.fxGapPct).toBe("7.49");
  });
});

describe("F6 oversized input is refused with bounded work", () => {
  it("oversized_decimal_and_excessive_nesting_refuse_with_bounded_work", () => {
    const t0 = performance.now();
    expect(why(estimate(input([inc("a", { amount: "9".repeat(100_000) })])))).toContain("longer than 512 characters");
    expect(why(estimate(input([inc("a", { amount: "9".repeat(60) })])))).toContain("Entry a: amount is not a plain decimal");
    let deep: unknown = 1;
    for (let i = 0; i < 100_000; i++) deep = [deep];
    expect(why(estimate({ ...input([]), extra: deep } as never))).toContain("nested more deeply");
    expect(why(estimate(input(Array.from({ length: 20_001 }, (_, i) => inc(`e${i}`)))))).toContain("more than 20000 entries");
    expect(why(estimate({ ...input([]), [`k${"x".repeat(1000)}`]: 1 } as never))).toContain("field name longer than 64");
    const wide = Array.from({ length: 1_000_001 }, () => 0);
    expect(why(estimate({ ...input([]), extra: wide } as never))).toContain("too large");
    expect(performance.now() - t0).toBeLessThan(5_000);
  });
  it("a long id is refused before any reason echoes it", () => {
    const r = why(estimate(input([inc("x".repeat(600))])));
    expect(r.length).toBeLessThan(500);
  });
});

describe("F7 rates are used exactly to 18 places", () => {
  it("seven_decimal_official_and_market_rates_are_used_exactly", () => {
    const e = inc("a", { amount: "1", fx: { statutory: cbn("1500.1234567", "2026-05-10"), economic: mkt("1600.7654321", "2026-05-10") } });
    const line = ok(estimate(input([e]))).incomeLines[0]!;
    expect(line.ngnPerUnit).toBe("1500.1234567");
    expect(line.ngnValue).toBe("1500.12");
    expect(line.economicNgnValue).toBe("1600.77");
    expect(estimate(input([inc("b", { fx: { statutory: cbn(`1500.${"1".repeat(18)}`, "2026-05-10"), economic: null } })])).status).toBe("ok");
    expect(why(estimate(input([inc("b", { fx: { statutory: cbn(`1500.${"1".repeat(19)}`, "2026-05-10"), economic: null } })])))).toContain(
      "more than 18 decimal places",
    );
  });
});

describe("F8 the stamp duty notice never throws and follows the rule file", () => {
  const withStamp = (f: (sd: Record<string, unknown>) => void) => {
    const r = structuredClone(getRules("NG", 2026)) as unknown as Rules;
    f(r.stampDuty as unknown as Record<string, unknown>);
    return r;
  };
  it("stamp_notice_refuses_malformed_rules_and_tracks_corrected_bearer", () => {
    for (const bad of [null, undefined, {}, { stampDuty: null }, withStamp((sd) => (sd.rate = "abc")), withStamp((sd) => delete sd.notice)]) {
      expect(() => stampDutyNotice(bad as never)).not.toThrow();
      expect(stampDutyNotice(bad as never).status).toBe("refused");
    }
    const hostile = { get stampDuty() { throw new Error("boom"); } };
    expect(stampDutyNotice(hostile as never).status).toBe("refused");
    const corrected = withStamp((sd) => {
      sd.borneBy = "transferor";
      sd.notice = "Stamp duty of {ratePct}% may be taken from your payout.";
    });
    const n = stampDutyNotice(corrected);
    expect(n).toMatchObject({ status: "requires_review", borneBy: "transferor", ratePct: "1.50" });
    if (n.status !== "requires_review") throw new Error("refused");
    expect(n.message).toBe("Stamp duty of 1.50% may be taken from your payout. This needs review by a tax practitioner.");
    const est = ok(estimate(input([]), corrected));
    expect(est.informational.find((i) => i.kind === "stamp_duty")?.message).toContain("borne by the transferor");
  });
});

describe("F9 every legal note has a source", () => {
  it("all_legal_informational_notes_resolve_to_sources_with_confidence", () => {
    const r = ok(estimate(input([inc("a")])));
    const sourced = new Map(r.sources.map((s) => [s.ruleId, s]));
    for (const n of r.informational.filter((i) => i.kind === "not_modelled" || i.kind === "stamp_duty")) {
      const s = sourced.get(n.id);
      expect(s, n.id).toBeDefined();
      expect(s!.url).toMatch(/^https:\/\//);
      expect(["primary", "secondary", "single_secondary"]).toContain(s!.confidence);
    }
  });
  it("no not-modelled note states a rate", () => {
    for (const n of getRules("NG", 2026)!.notModelled) expect(`${n.title} ${n.reason}`).not.toMatch(/\d\s*%/);
  });
});

describe("instants stay exact", () => {
  it("refuses years outside 1900 to 2199, where microseconds would stop being exact", () => {
    for (const asOf of ["2200-01-01T00:00:00Z", "3000-01-01T00:00:00Z", "1899-12-31T23:59:59Z"]) {
      expect(why(estimate(input([], { asOf })))).toContain("asOf is not a valid date");
    }
  });
  it("refuses an account with more than 1,000 gaps before reading them", () => {
    const gaps = Array.from({ length: 1001 }, () => ({ from: "2025-03-01T00:00:00Z", to: "2025-04-01T00:00:00Z" }));
    expect(why(estimate(input([], { accounts: [{ ...acct, gaps }] })))).toContain("more than 1000 gaps");
  });
});

describe("tax r2 pass 3 follow-ups", () => {
  it("a refusal lists at most 50 reasons and says how many more", () => {
    const bad = Array.from({ length: 120 }, (_, i) => inc(`e${i}`, { asset: "" }));
    const r = estimate(input(bad));
    if (r.status !== "refused") throw new Error("expected a refusal");
    expect(r.reasons).toHaveLength(51);
    expect(r.reasons[50]).toBe("And 70 more problems like these.");
  });
  it("a tax year whose end cannot be compared exactly is refused, even with rules supplied", () => {
    const rules = structuredClone(getRules("NG", 2026)) as unknown as Rules;
    expect(why(estimate(input([], { taxYear: 2199, asOf: "2199-06-01T00:00:00Z" }), { ...rules, year: 2199 }))).toContain("outside the years");
  });
  it("an account synced before the year began means no income is counted, and the note says why", () => {
    const old = { ...acct, id: "a0", label: "Old", lastSyncedAt: "2025-12-31T23:00:00+01:00" };
    const fresh = { ...acct, lastSyncedAt: "2026-01-01T00:20:00+01:00" };
    const e = inc("a", { occurredAt: "2026-01-01T00:10:00+01:00", fx: { statutory: cbn("1500", "2026-01-01", { retrievedAt: "2026-01-01T00:15:00+01:00" }), economic: null } });
    const r = ok(estimate(input([e], { asOf: "2026-01-01T00:30:00+01:00", accounts: [old, fresh] })));
    expect(r.grossIncomeNgn).toBe("0.00");
    expect(r.informational.find((n) => n.kind === "history_cutoff")?.message).toContain("counts no income yet");
  });
});
