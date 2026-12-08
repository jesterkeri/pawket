import {
  type Dec,
  formatKobo,
  formatRatio,
  koboTimesRate,
  mulToKobo,
  MAX_DEC_LEN,
  parseDec,
  pow10,
  toKobo,
} from "./decimal";
import { getRules } from "./rules";
import type {
  BandResult,
  DeepReadonly,
  EstimateInput,
  EstimateResult,
  DeclaredIncomeLine,
  Informational,
  IncomeLine,
  LedgerEntry,
  Rules,
  SourceRef,
  StampDutyNotice,
} from "./types";

type R = DeepReadonly<Rules>;

export const DISCLAIMER = "This is an estimate, not tax advice.";
const DEFAULT_STALE_HOURS = 24;
/** Longest sync lag an app may allow. Past it an account's history is too old to stand for the year so far. */
const MAX_STALE_HOURS = 72;
/** USDC on Solana has 6 decimals, so a ledger amount with more cannot be a real transfer. */
const MAX_AMOUNT_DP = 6;
/**
 * Most decimal places an exchange rate (statutory or economic) may carry. Rates
 * are used exactly, whatever their precision; this only bounds the work.
 */
const MAX_RATE_DP = 18;
/** Most decimal places a naira amount typed by a person may carry (kobo). */
const MAX_NAIRA_INPUT_DP = 2;
/** Size limits, checked before any other work, so oversized input is refused quickly. */
const MAX_ENTRIES = 20_000;
const MAX_ACCOUNTS = 50;
const MAX_GAPS = 1_000;
/** Values (objects, lists, strings, numbers) in the whole input. */
const MAX_VALUES = 1_000_000;
/** Containers below the input: entries[i].fx.statutory is 4 deep. */
const MAX_DEPTH = 5;
const MAX_STRING_LEN = 512;
/** Years an instant may have. Microseconds stay exact in a double only until about 2255. */
const MIN_YEAR = 1900;
const MAX_YEAR = 2199;
const MAX_KEY_LEN = 64;
/** Longest note on income declared from elsewhere. */
const MAX_NOTE_LEN = 200;
/** Most fields in one object: the documented structure's largest has about ten. */
const MAX_FIELDS = 64;
const DIRECTIONS: readonly string[] = ["in", "out"];
const KINDS: readonly string[] = ["income", "own_transfer", "cashout", "split_internal", "refund", "other"];

const toSource = (r: { id: string; citation: string; url: string; confidence: SourceRef["confidence"] }): SourceRef => ({
  ruleId: r.id,
  citation: r.citation,
  url: r.url,
  confidence: r.confidence,
});

/** Most reasons a refusal lists; past it, one line says how many more there are. */
const MAX_REASONS = 50;

function refuse(reasons: string[]): EstimateResult {
  const shown = reasons.length > MAX_REASONS ? [...reasons.slice(0, MAX_REASONS), `And ${reasons.length - MAX_REASONS} more ${reasons.length - MAX_REASONS === 1 ? "problem" : "problems"} like these.`] : reasons;
  return { status: "refused", reasons: shown, disclaimer: DISCLAIMER };
}

const INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function daysInMonth(y: number, m: number): number {
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function validYmd(y: number, m: number, d: number): boolean {
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

/**
 * Parses an instant that must carry Z or a numeric offset, checking every
 * component by hand. NaN when any part is impossible. Never uses Date.parse,
 * which rolls 30 February over to 2 March.
 */
function us(iso: string): number {
  if (typeof iso !== "string") return Number.NaN;
  const m = INSTANT_RE.exec(iso);
  if (!m) return Number.NaN;
  const [y, mo, d, h, mi] = [m[1], m[2], m[3], m[4], m[5]].map(Number) as [number, number, number, number, number];
  const sec = m[6] === undefined ? 0 : Number(m[6]);
  if (y < MIN_YEAR || y > MAX_YEAR || !validYmd(y, mo, d) || h > 23 || mi > 59 || sec > 59) return Number.NaN;
  const frac = m[7] ?? "";
  // finer than a microsecond cannot be compared exactly, so it is refused rather than rounded
  if (/[1-9]/.test(frac.slice(6))) return Number.NaN;
  const micro = Number(frac.slice(0, 6).padEnd(6, "0"));
  let offsetMin = 0;
  if (m[8] !== "Z") {
    const sign = m[8]!.startsWith("-") ? -1 : 1;
    const oh = Number(m[8]!.slice(1, 3));
    const om = Number(m[8]!.slice(4, 6));
    if (om > 59 || oh > 14 || (oh === 14 && om > 0)) return Number.NaN;
    offsetMin = sign * (oh * 60 + om);
  }
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo - 1, d);
  dt.setUTCHours(h, mi, sec, 0);
  // whole microseconds: exact in a double until the year 2255
  return (dt.getTime() - offsetMin * 60_000) * 1000 + micro;
}

/** True only for a real calendar date written YYYY-MM-DD. */
function validDate(d: unknown): d is string {
  if (typeof d !== "string") return false;
  const m = DATE_RE.exec(d);
  // The same years as instants, so a date's start can always be compared exactly.
  return !!m && Number(m[1]) >= MIN_YEAR && Number(m[1]) <= MAX_YEAR && validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
}

/** A finite positive number as the exact decimal JavaScript prints for it ("2.3", "2e-7"), as num / den. */
function decimalOf(n: number): { num: bigint; den: bigint } {
  const m = /^(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(n));
  if (!m) throw new Error(`not a plain positive number: ${n}`);
  const frac = m[2] ?? "";
  const exp = Number(m[3] ?? 0) - frac.length;
  const digits = BigInt(m[1]! + frac);
  return exp >= 0 ? { num: digits * BigInt(10) ** BigInt(exp), den: BigInt(1) } : { num: digits, den: BigInt(10) ** BigInt(-exp) };
}

const nonEmpty = (s: unknown): s is string => typeof s === "string" && s.trim() !== "";
const CONFIDENCES: readonly unknown[] = ["primary", "secondary", "single_secondary"];

/** Local calendar date (YYYY-MM-DD) of an instant, in the rules' timezone. */
function localDate(instantUs: number, offset: string): string {
  const sign = offset.startsWith("-") ? -1 : 1;
  const [h = "0", m = "0"] = offset.slice(1).split(":");
  const shift = sign * (Number(h) * 60 + Number(m)) * 60_000;
  return new Date(Math.floor(instantUs / 1000) + shift).toISOString().slice(0, 10);
}

type Quote = LedgerEntry["fx"]["statutory"] & object;

/** Fields every quote needs, statutory or economic. Returns a reason or null. */
function checkQuoteShape(e: LedgerEntry, q: Quote, label: string, asOfUs: number, assetBase: string | undefined, offset: string, currency: string): string | null {
  const who = `Entry ${e.id}: the ${label}`;
  if (q === null || typeof q !== "object" || Array.isArray(q)) return `${who} is malformed.`;
  if (!nonEmpty(q.provider)) return `${who} has no provider.`;
  if (q.quote !== currency) return `${who} must be quoted in ${currency}, got "${shown(q.quote)}".`;
  if (!nonEmpty(q.base) || q.base !== assetBase) {
    return `${who} is for the pair ${shown(q.base)}/${shown(q.quote)}, but ${e.asset} must be valued with a ${String(assetBase)}/${currency} rate.`;
  }
  if (!nonEmpty(q.sourceUrl)) return `${who} has no sourceUrl.`;
  if (!validDate(q.date)) return `${who} date is not a valid YYYY-MM-DD date.`;
  const got = us(q.retrievedAt);
  if (Number.isNaN(got)) return `${who}: retrievedAt is not a valid date with a Z or +HH:MM offset.`;
  if (got > asOfUs) return `${who}: retrievedAt (${q.retrievedAt}) is after ${String(asOfLabel(asOfUs))}. That cannot be right.`;
  if (got < us(`${q.date}T00:00:00${offset}`)) {
    return `${who}: retrievedAt (${q.retrievedAt}) is before the start of the quote date ${q.date}. A rate cannot be fetched before its day begins.`;
  }
  try {
    if (parseDec(q.ngnPerUnit).scale > MAX_RATE_DP) {
      return `${who} has more than ${MAX_RATE_DP} decimal places.`;
    }
  } catch {
    // An unparseable rate is reported by the caller.
  }
  return null;
}

const asOfLabel = (t: number): string => new Date(Math.floor(t / 1000)).toISOString();

function baseFor(rules: R, asset: string): string | undefined {
  const map = rules.valuation.assetBase;
  return typeof asset === "string" && Object.prototype.hasOwnProperty.call(map, asset) ? map[asset] : undefined;
}

function checkStatutory(e: LedgerEntry, q: Quote, rules: R, asOfUs: number): string | null {
  const base = baseFor(rules, e.asset);
  if (base === undefined) {
    return `Entry ${e.id}: ${shown(e.asset)} cannot be valued yet. Only ${Object.keys(rules.valuation.assetBase).join(", ")} can be valued today.`;
  }
  const bad = checkQuoteShape(e, q, "official naira rate", asOfUs, base, rules.timezoneOffset, rules.currency);
  if (bad) return bad;
  const prov = rules.valuation.statutoryProviders.find((p) => p.id === q.provider);
  if (!prov) return `Entry ${e.id}: the official naira rate comes from provider "${q.provider}", which is not an accepted official source.`;
  if (!isHttps(q.sourceUrl)) return `Entry ${e.id}: the official naira rate sourceUrl must be an https URL in plain ASCII with no spaces.`;
  if (!q.sourceUrl.startsWith(prov.urlPrefix)) {
    return `Entry ${e.id}: the official naira rate sourceUrl must start with ${prov.urlPrefix} for provider ${prov.id}.`;
  }
  return null;
}

function checkEconomic(e: LedgerEntry, q: Quote, rules: R, asOfUs: number): string | null {
  const bad = checkQuoteShape(e, q, "market rate", asOfUs, baseFor(rules, e.asset), rules.timezoneOffset, rules.currency);
  if (bad) return bad;
  if (!isHttps(q.sourceUrl)) return `Entry ${e.id}: the market rate sourceUrl must be an https URL in plain ASCII with no spaces.`;
  try {
    if (parseDec(q.ngnPerUnit).n === 0n) return `Entry ${e.id}: the market rate is zero.`;
  } catch {
    return `Entry ${e.id}: the market rate is ${tooLongDec(q.ngnPerUnit) ? `longer than ${MAX_DEC_LEN} characters` : "not a valid number"}.`;
  }
  return null;
}

/**
 * Naira the user typed into a form may carry stray spaces, so those are
 * trimmed. Ledger amounts and rates come from data and are parsed strictly.
 */
function parseTypedNaira(v: unknown) {
  if (typeof v !== "string") throw new RangeError("not a string");
  return parseDec(v.trim());
}

/** An amount with trailing fractional zeros removed, or the raw value if it does not parse. */
function canonicalAmount(v: unknown): unknown {
  try {
    const t = parseDec(v as string);
    let n = t.n;
    let scale = t.scale;
    while (scale > 0 && n % 10n === 0n) {
      n /= 10n;
      scale -= 1;
    }
    return `${n}e-${scale}`;
  } catch {
    return v;
  }
}

/** A decimal string longer than can be read: its reason names the length, not some other fault. */
const tooLongDec = (v: unknown) => typeof v === "string" && v.length > MAX_DEC_LEN;

/** A value given in the wrong form, said so: text is quoted and named as text ("the text \"2026\""). */
const asGiven = (v: unknown): string => (typeof v === "string" ? `the text "${v.length > 40 ? `${v.slice(0, 40)}…` : v}"` : shown(v));

/** An input value inside a reason: text as is (the limits keep it short), anything else by its kind only, so a
 *  huge list or object is never turned into text. */
const shown = (v: unknown): string =>
  typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" || v === null || v === undefined ? String(v) : Array.isArray(v) ? "a list" : `a ${typeof v}`;

/** At most five names, then how many more: a reason stays short however many fields the input has. */
const few = (names: string[]) => (names.length <= 5 ? names.join(", ") : `${names.slice(0, 5).join(", ")} and ${names.length - 5} more`);

/** An https link a browser can open: https://, no whitespace, and parsable ("https://[" is not). */
const isHttps = (u: unknown): u is string => {
  // Printable ASCII only (an internationalised host in its xn-- form): parsing a long Unicode host costs enough per
  // entry to break the 1 second bound at the entry limit.
  if (typeof u !== "string" || !/^https:\/\/[\x21-\x7e]+$/.test(u)) return false;
  try {
    return new URL(u).protocol === "https:";
  } catch {
    return false;
  }
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * One pass over the whole input, before anything reads it, with an explicit
 * stack (no recursion) and hard limits on size, nesting and string length, so
 * oversized or deeply nested input is refused with bounded work. It also refuses
 * any object with its own toString or valueOf field (e.g. {"toString": 1}), the
 * only way JSON can make string conversion throw, because reasons interpolate
 * input values.
 */
function limitsReason(input: object): string | null {
  // The fourth field: this value is a list slot, already counted with its list's length.
  const stack: [unknown, string, number, boolean][] = [[input, "input", 0, false]];
  const seen = new Set<object>();
  let values = 0;
  while (stack.length > 0) {
    const [v, path, depth, counted] = stack.pop()!;
    if (!counted && ++values > MAX_VALUES) return `The input holds more than ${MAX_VALUES} values, which is too large.`;
    if (typeof v === "string") {
      if (v.length > MAX_STRING_LEN) return `${path} is longer than ${MAX_STRING_LEN} characters.`;
      continue;
    }
    // A list counts by its length, filled or not, every time it appears (a shared list is still that many values).
    if (Array.isArray(v) && (values += v.length) > MAX_VALUES) return `The input holds more than ${MAX_VALUES} values, which is too large.`;
    if (typeof v !== "object" || v === null || seen.has(v)) continue;
    seen.add(v);
    if (depth > MAX_DEPTH) return `${path} is nested more deeply than the documented structure allows.`;
    if (!Array.isArray(v) && (Object.hasOwn(v, "toString") || Object.hasOwn(v, "valueOf"))) {
      return `${path} has a "toString" or "valueOf" field, which is not part of the documented structure.`;
    }
    // An object's fields counted with an early stop, before they are listed: a huge one costs one partial read.
    if (!Array.isArray(v)) {
      let n = 0;
      for (const _ in v) if (++n > MAX_FIELDS) return `${path} has more than ${MAX_FIELDS} fields, more than the documented structure has.`;
    }
    const keys = Object.keys(v);
    if (keys.length > MAX_VALUES) return `The input holds more than ${MAX_VALUES} values, which is too large.`;
    for (const k of keys) {
      if (k.length > MAX_KEY_LEN) return `${path} has a field name longer than ${MAX_KEY_LEN} characters.`;
      stack.push([(v as Record<string, unknown>)[k], Array.isArray(v) ? `${path}[${k}]` : `${path}.${k}`, depth + 1, Array.isArray(v)]);
    }
  }
  return null;
}

/** A ledger amount: a plain decimal with at most MAX_AMOUNT_DP places. */
function validAmount(v: unknown): boolean {
  try {
    return parseDec(v as string).scale <= MAX_AMOUNT_DP;
  } catch {
    return false;
  }
}

/**
 * The structure every later check relies on, so malformed JSON is refused with
 * a reason instead of throwing. Values are checked later.
 */
function shapeReasons(input: unknown): string[] {
  if (!isObject(input)) return ["The estimate input must be an object."];
  // Counts first: they are cheap, and they bound everything after them.
  if (Array.isArray(input.entries) && input.entries.length > MAX_ENTRIES) return [`The ledger has more than ${MAX_ENTRIES} entries, which is more than one estimate takes.`];
  if (Array.isArray(input.accounts) && input.accounts.length > MAX_ACCOUNTS) return [`There are more than ${MAX_ACCOUNTS} linked accounts, which is more than one estimate takes.`];
  if (Array.isArray(input.accounts)) {
    for (const [i, a] of input.accounts.entries()) {
      if (isObject(a) && Array.isArray(a.gaps) && a.gaps.length > MAX_GAPS) return [`Account ${i + 1} has more than ${MAX_GAPS} gaps, which is more than one estimate takes.`];
    }
  }
  const limits = limitsReason(input);
  if (limits) return [limits];
  const reasons: string[] = [];
  if (!Array.isArray(input.accounts)) reasons.push("accounts must be a list.");
  else {
    const ids = new Set<string>();
    // Array.from turns holes into undefined, so a sparse list is refused by name, not by the backstop.
    Array.from(input.accounts as unknown[]).forEach((a: unknown, i: number) => {
      if (!isObject(a)) {
        reasons.push(`Account ${i + 1} must be an object.`);
        return;
      }
      // Entries are matched to accounts by id, so ids must exist and be unique.
      if (typeof a.id !== "string" || a.id.trim() === "") reasons.push(`Account ${i + 1} has no id.`);
      else if (ids.has(a.id)) reasons.push(`Account id "${a.id}" appears more than once.`);
      else ids.add(a.id);
      // Reasons name accounts by label, so it must be text.
      if (typeof a.label !== "string" || a.label.trim() === "") reasons.push(`Account ${i + 1} has no label (a non-empty string).`);
      if (!Array.isArray(a.gaps)) reasons.push(`Account ${i + 1}: gaps must be a list (empty if there are none).`);
      else if (!Array.from(a.gaps as unknown[]).every(isObject)) reasons.push(`Account ${i + 1}: every gap must be an object with from and to.`);
    });
  }
  if (!Array.isArray(input.entries)) reasons.push("entries must be a list.");
  else
    Array.from(input.entries as unknown[]).forEach((e: unknown, i: number) => {
      if (!isObject(e)) {
        reasons.push(`Entry ${i + 1} must be an object.`);
        return;
      }
      // Duplicates are found by id, so it must be a non-empty string: 1 and "1"
      // would otherwise count the same payment twice.
      if (typeof e.id !== "string" || e.id.trim() === "") {
        reasons.push(`Entry ${i + 1} has no id (a non-empty string).`);
        return;
      }
      // Every entry's fields are checked whether or not it counts as income, so
      // a malformed entry is never silently passed over.
      if (typeof e.txHash !== "string" || e.txHash.trim() === "") reasons.push(`Entry ${e.id} has no txHash (a non-empty string).`);
      if (typeof e.transferIndex !== "number" || !Number.isSafeInteger(e.transferIndex) || e.transferIndex < 0) {
        reasons.push(`Entry ${e.id} has no transferIndex (a whole number from 0: which transfer in the transaction it is).`);
      }
      if (typeof e.asset !== "string" || e.asset.trim() === "") reasons.push(`Entry ${e.id} has no asset (a non-empty string).`);
      if (!validAmount(e.amount)) reasons.push(`Entry ${e.id}: amount is not a plain decimal ${tooLongDec(e.amount) ? `of at most ${MAX_DEC_LEN} characters` : `with at most ${MAX_AMOUNT_DP} decimal places`}.`);
      if (!isObject(e.fx)) reasons.push(`Entry ${e.id}: fx must be an object with statutory and economic quotes.`);
    });
  if (!isObject(input.profile)) reasons.push("profile must be an object.");
  return reasons;
}

/** What a rules copy lacks beyond its sources and figures (checked first), or null: the text every note and line shows, the
 *  rate providers and valued assets, and income tax bands that run from 0 upwards with no gap or overlap, the last open. */
function rulesFault(rules: R): string | null {
  // every date, figure and note uses these: a Lagos-style offset (+01:00) and a three-letter currency (NGN)
  // checked by the same reader every date uses, so an offset it would refuse (+14:30) is a rules fault here, not a bad year
  if (typeof rules.timezoneOffset !== "string" || !/^[+-]\d\d:\d\d$/.test(rules.timezoneOffset) || Number.isNaN(us(`2026-06-01T00:00:00${rules.timezoneOffset}`))) {
    return "the time zone offset is not of the form +01:00";
  }
  if (typeof rules.currency !== "string" || !/^[A-Z]{3}$/.test(rules.currency)) return "the currency is not a three-letter code";
  const v = rules.valuation as unknown as Record<string, unknown>;
  if (!nonEmpty(v.basis) || !nonEmpty(v.note) || !nonEmpty(v.assetBaseNote)) return "the valuation rule lacks its basis, note or asset note";
  const providers: unknown = v.statutoryProviders;
  if (!Array.isArray(providers) || providers.length === 0 || Array.from(providers as unknown[]).some((p) => !isObject(p) || !nonEmpty(p.id) || !nonEmpty(p.name) || !isHttps(p.urlPrefix))) {
    return "the valuation rule does not name its official rate providers, each with an id, a name and an https address";
  }
  const base: unknown = v.assetBase;
  if (!isObject(base) || Object.keys(base).length === 0 || Object.values(base).some((b) => !nonEmpty(b))) return "the valuation rule does not say which assets it can value";
  if (Array.from(rules.notModelled as unknown[]).some((n) => !isObject(n) || !nonEmpty(n.title) || !nonEmpty(n.reason))) return "something not modelled lacks its title or reason";
  // the bands are valid decimals here (checked before this)
  const bands = rules.pit.bands;
  let edge = 0n;
  for (const [i, b] of bands.entries()) {
    const from = wholeKobo(parseDec(b.from));
    const to = b.to === null ? null : wholeKobo(parseDec(b.to));
    if (from === null || (b.to !== null && to === null)) return "an income tax band boundary is not a whole kobo amount";
    const last = i === bands.length - 1;
    if (from !== edge || (to === null) !== last || (to !== null && to <= from)) return "the income tax bands do not run from 0 upwards without a gap or overlap, the last one open";
    edge = to ?? 0n;
  }
  if (bands.length === 0) return "the income tax bands are empty";
  return null;
}

/** A decimal as kobo, exactly, or null when it has a fraction of a kobo (so boundaries are compared without rounding). */
function wholeKobo(x: Dec): bigint | null {
  if (x.scale <= 2) return x.n * pow10(2 - x.scale);
  const unit = pow10(x.scale - 2);
  return x.n % unit === 0n ? x.n / unit : null;
}

/**
 * `rulesOverride` exists so tests can exercise a rules file the registry does
 * not hold. Production callers leave it out.
 */
export function estimate(input: EstimateInput, rulesOverride?: R): EstimateResult {
  // Malformed JSON must be refused, never thrown. The checks below are meant to
  // catch it first; this is the backstop for anything they miss.
  try {
    return estimateChecked(input, rulesOverride);
  } catch (err) {
    // Nothing from the error is trusted: a hostile one can throw again from its own name.
    let kind = "error";
    try {
      if (err instanceof Error && typeof err.name === "string" && /^[A-Za-z]{1,32}$/.test(err.name)) kind = err.name;
    } catch {
      // keep "error"
    }
    return refuse([`The input could not be read (${kind}). Check that it matches the documented structure.`]);
  }
}

function estimateChecked(input: EstimateInput, rulesOverride?: R): EstimateResult {
  // Inputs often arrive as JSON from an untyped boundary: "2026" as a string
  // would still find the rules but break the period arithmetic, so check types.
  const shape = shapeReasons(input);
  if (shape.length > 0) return refuse(shape);
  if (typeof input.taxYear !== "number" || !Number.isInteger(input.taxYear)) {
    return refuse([`taxYear must be a whole number, got ${asGiven(input.taxYear)}.`]);
  }
  if (typeof input.country !== "string") {
    return refuse([`country must be a string, got ${shown(input.country)}.`]);
  }
  const rules = rulesOverride ?? getRules(input.country, input.taxYear);
  if (!rules) {
    return refuse([`No tax rules for ${input.country} ${input.taxYear}.`]);
  }
  // A rules copy (rulesOverride) is not checked like the registry's files: every rule that cites a source is
  // checked here, used or not, and the copy must be for the input's country and year.
  if (rules.country !== input.country || rules.year !== input.taxYear) {
    return refuse([`These tax rules are not for ${input.country} ${input.taxYear}.`]);
  }
  if (!Array.isArray(rules.notModelled)) return refuse(["The tax rules could not be used: the list of things not modelled is missing."]);
  const cited: unknown[] = [rules.virtualAssetIncome, rules.valuation, rules.pit, rules.rentRelief, rules.stampDuty, ...rules.notModelled];
  // by index: a missing rule is itself undefined, so find() could not tell it from "none bad"
  const badAt = cited.findIndex((r) => !isObject(r) || !nonEmpty(r.id) || !nonEmpty(r.citation) || !isHttps(r.url) || !CONFIDENCES.includes(r.confidence));
  if (badAt >= 0) {
    const badSource = cited[badAt];
    const id = isObject(badSource) && nonEmpty(badSource.id) ? ` ${JSON.stringify(badSource.id)}` : "";
    return refuse([`The tax rules could not be used: the rule${id} has no https source link, citation or valid confidence.`]);
  }
  // The numbers the estimate computes with, and each band's id (it names the band's source), checked up front so a
  // bad copy is refused for that reason rather than as unreadable input.
  const isDec = (v: unknown) => {
    try {
      parseDec(v as string);
      return true;
    } catch {
      return false;
    }
  };
  const pitBands: unknown = rules.pit.bands;
  const badNumber = !Array.isArray(pitBands)
    ? "the income tax bands"
    : Array.from(pitBands as unknown[]).some((b: unknown) => !isObject(b) || !nonEmpty(b.id) || !isDec(b.from) || (b.to !== null && !isDec(b.to)) || !isDec(b.rate))
      ? "an income tax band"
      : !isDec(rules.rentRelief.rate) || !isDec(rules.rentRelief.capNgn)
        ? "rent relief"
        : !isDec(rules.stampDuty.rate)
          ? "stamp duty"
          : null;
  if (badNumber) return refuse([`The tax rules could not be used: ${badNumber} has a missing id or a number that is not a valid decimal.`]);
  // the stamp duty note names who bears the duty, as stampDutyNotice also checks
  const borne: unknown = rules.stampDuty.borneBy;
  if (borne !== "transferee" && borne !== "transferor") return refuse(["The tax rules could not be used: the stamp duty rule does not say who bears the duty."]);
  const fault = rulesFault(rules);
  if (fault) return refuse([`The tax rules could not be used: ${fault}.`]);

  const reasons: string[] = [];
  const asOfUs = us(input.asOf);
  if (Number.isNaN(asOfUs)) {
    return refuse([`asOf is not a valid date with a Z or +HH:MM offset: ${shown(input.asOf)}`]);
  }
  if (rules.valuation.rateDateRule !== "same_day") {
    return refuse([`Unsupported rate date rule "${String(rules.valuation.rateDateRule)}" in the ${rules.country} ${rules.year} rules.`]);
  }

  const periodStart = us(`${input.taxYear}-01-01T00:00:00${rules.timezoneOffset}`);
  const periodEnd = us(`${input.taxYear + 1}-01-01T00:00:00${rules.timezoneOffset}`);
  if (Number.isNaN(periodStart) || Number.isNaN(periodEnd)) {
    return refuse([`The tax year ${input.taxYear} is outside the years an estimate can cover.`]);
  }
  if (asOfUs < periodStart) {
    return refuse([`asOf (${input.asOf}) is before ${input.taxYear} begins, so the tax year has not started.`]);
  }
  // Only a missing value takes the default: null or any other non-number is refused.
  const staleHours = input.staleAfterHours === undefined ? DEFAULT_STALE_HOURS : input.staleAfterHours;
  if (typeof staleHours !== "number" || !Number.isFinite(staleHours) || staleHours <= 0 || staleHours > MAX_STALE_HOURS) {
    return refuse([`staleAfterHours must be more than 0 and at most ${MAX_STALE_HOURS} hours, got ${asGiven(input.staleAfterHours)}.`]);
  }
  // Exact: the hours as the decimal they are written as (2.3, not 2.29999...), against whole microseconds.
  const stale = decimalOf(staleHours);
  const olderThanStale = (lagUs: number) => BigInt(lagUs) * stale.den > stale.num * BigInt(3_600_000_000);

  // Accounts: there must be at least one, and each must be fresh and gap free.
  if (input.accounts.length === 0) {
    reasons.push("No linked accounts, so Pawket cannot tell whether your history is complete.");
  }
  for (const a of input.accounts) {
    const synced = us(a.lastSyncedAt);
    if (Number.isNaN(synced)) {
      reasons.push(`Account "${a.label}": lastSyncedAt is not a valid date with a Z or +HH:MM offset.`);
    } else if (synced > asOfUs) {
      reasons.push(`Account "${a.label}" says it was synced at ${a.lastSyncedAt}, which is after ${input.asOf}. That cannot be right.`);
    } else if (olderThanStale(asOfUs - synced)) {
      reasons.push(`Account "${a.label}" was last synced at ${a.lastSyncedAt}, which is too old. Sync it again.`);
    }
    if (!Number.isNaN(synced) && asOfUs >= periodEnd && synced < periodEnd) {
      reasons.push(`Account "${a.label}" was last synced at ${a.lastSyncedAt}, before ${input.taxYear} ended, so income from the end of the year may be missing. Sync it again.`);
    }
    const cov = us(a.coverageFrom);
    if (!Number.isNaN(synced) && !Number.isNaN(cov) && synced < cov) {
      reasons.push(`Account "${a.label}": lastSyncedAt (${a.lastSyncedAt}) is before coverageFrom (${a.coverageFrom}). That cannot be right.`);
    }
    if (!Number.isNaN(cov) && cov > asOfUs) {
      reasons.push(`Account "${a.label}": coverageFrom (${a.coverageFrom}) is after ${input.asOf}. That cannot be right.`);
    }
    let required = periodStart;
    let openedOk = true;
    if (a.openedAt !== undefined) {
      const opened = us(a.openedAt);
      if (Number.isNaN(opened)) {
        openedOk = false;
        reasons.push(`Account "${a.label}": openedAt is not a valid date with a Z or +HH:MM offset.`);
      } else {
        if (opened > asOfUs) {
          openedOk = false;
          reasons.push(`Account "${a.label}": openedAt (${a.openedAt}) is after ${input.asOf}. That cannot be right.`);
        }
        if (!Number.isNaN(synced) && synced < opened) {
          openedOk = false;
          reasons.push(`Account "${a.label}": lastSyncedAt (${a.lastSyncedAt}) is before openedAt (${a.openedAt}). That cannot be right.`);
        }
        if (opened > required) required = opened;
      }
    }
    if (Number.isNaN(cov)) {
      reasons.push(`Account "${a.label}": coverageFrom is not a valid date with a Z or +HH:MM offset.`);
    } else if (openedOk && cov > required) {
      reasons.push(`Account "${a.label}" only has complete history from ${a.coverageFrom}, which is after ${new Date(Math.floor(required / 1000)).toISOString()}. Income before that date may be missing.`);
    }
    for (const g of a.gaps) {
      const from = us(g.from);
      const to = us(g.to);
      if (Number.isNaN(from) || Number.isNaN(to)) {
        if (Number.isNaN(from)) reasons.push(`Account "${a.label}": gap from is not a valid date with a Z or +HH:MM offset.`);
        if (Number.isNaN(to)) reasons.push(`Account "${a.label}": gap to is not a valid date with a Z or +HH:MM offset.`);
      } else if (from > to) {
        reasons.push(`Account "${a.label}" has a gap that ends before it starts (${g.from} to ${g.to}).`);
      } else if (from < to && from < periodEnd && to > periodStart) {
        // A gap is [from, to): `to` is the instant history resumes, the same
        // meaning as coverageFrom. The year is [start, end). So a gap that only
        // touches the year at one end does not overlap it.
        reasons.push(`Account "${a.label}" has missing history from ${g.from} to ${g.to}, which overlaps ${input.taxYear}.`);
      }
    }
  }

  // The one instant every account's history is proven complete up to: the end of the year once every account is
  // synced past it, else the oldest sync (never before the year starts). Income is counted up to it and no further,
  // so the estimate is one consistent snapshot, and the result says where it ends.
  const yearStartRaw = `${input.taxYear}-01-01T00:00:00${rules.timezoneOffset}`;
  let until = periodEnd;
  let untilRaw = `${input.taxYear + 1}-01-01T00:00:00${rules.timezoneOffset}`;
  for (const a of input.accounts) {
    const synced = us(a.lastSyncedAt);
    if (synced < until) {
      until = synced;
      untilRaw = a.lastSyncedAt;
    }
  }
  // An account last synced before the year began proves nothing about the year, not even its first instant.
  const nothingProven = until < periodStart;
  if (nothingProven) {
    until = periodStart;
    untilRaw = yearStartRaw;
  }
  const wholeYear = until === periodEnd;
  let notYetCounted = 0;

  // Income entries.
  type Parsed = { e: (typeof input.entries)[number]; amt: Dec; rate: Dec };
  const parsed: Parsed[] = [];
  const seenIds = new Set<string>();
  const accountIds = new Set(input.accounts.map((a) => a.id));
  const syncedById = new Map<string, { label: string; raw: string; us: number }>();
  for (const a of input.accounts) syncedById.set(a.id, { label: a.label, raw: a.lastSyncedAt, us: us(a.lastSyncedAt) });
  const openedAtById = new Map<string, { label: string; raw: string; us: number }>();
  for (const a of input.accounts) {
    if (a.openedAt !== undefined) openedAtById.set(a.id, { label: a.label, raw: a.openedAt, us: us(a.openedAt) });
  }
  // Every entry's kind and direction must be a known value, checked before any
  // filtering so an unknown value can never silently drop an entry.
  for (const e of input.entries) {
    if (!KINDS.includes(e.kind)) reasons.push(`Entry ${shown(e.id)} has an unknown kind "${shown(e.kind)}".`);
    if (!DIRECTIONS.includes(e.direction)) reasons.push(`Entry ${shown(e.id)} has an unknown direction "${shown(e.direction)}".`);
  }
  // A transfer is named by its transaction and its position in it
  // (txHash, transferIndex). It has one sender and one receiver, so it may
  // appear at most once going out and once coming in (a transfer between two
  // linked accounts is both), and every entry for it must agree on what moved.
  // Distinct positions are distinct payments, even with equal amounts. The hash
  // is compared without surrounding spaces, the amount as a number (10 = 10.0).
  // Case counts: Solana signatures are case-sensitive.
  /** Income-marked entries of a transfer that leaves and comes back to the same linked account: not counted. */
  const backToSelf = new Set<string>();
  if (reasons.length === 0) {
    const transfers = new Map<string, { id: string; asset: string; amount: unknown; when: number; in?: string; out?: string; income?: string; inAt?: string; outAt?: string }>();
    for (const e of input.entries) {
      const k = JSON.stringify([e.txHash.trim(), e.transferIndex]);
      const amount = canonicalAmount(e.amount);
      const dir = e.direction as "in" | "out";
      const when = us(e.occurredAt);
      const t = transfers.get(k);
      if (!t) transfers.set(k, { id: e.id, asset: e.asset, amount, when, [dir]: e.id });
      else if (t.asset !== e.asset || t.amount !== amount) {
        reasons.push(`Entries ${t.id} and ${e.id} name the same transfer (transaction ${e.txHash}, transfer ${e.transferIndex}) but disagree on its asset or amount.`);
      } else if (!Number.isNaN(t.when) && !Number.isNaN(when) && t.when !== when) {
        // One transfer happens at one instant; the same instant written with another offset is the same.
        reasons.push(`Entries ${t.id} and ${e.id} name the same transfer (transaction ${e.txHash}, transfer ${e.transferIndex}) but disagree on when it happened.`);
      } else if (t[dir] !== undefined) {
        reasons.push(`Entries ${t[dir]} and ${e.id} are the same transfer (transaction ${e.txHash}, transfer ${e.transferIndex}) listed twice.`);
      } else t[dir] = e.id;
      const rec = t ?? transfers.get(k)!;
      if (dir === "in" && e.kind === "income") rec.income = e.id;
      if (dir === "in") rec.inAt ??= e.accountId;
      else rec.outAt ??= e.accountId;
    }
    // Both ends in linked accounts: the person's own money moving, which is never income. Between two accounts an entry
    // marked income is refused (the ledger misread a move); back to the same account it is simply not counted. (An end on
    // an account that is not linked is refused below for that reason, not called the person's own.)
    for (const t of transfers.values()) {
      if (t.income !== undefined && t.out !== undefined && t.outAt === t.inAt && accountIds.has(t.inAt!)) backToSelf.add(t.income);
      else if (t.income !== undefined && t.out !== undefined && accountIds.has(t.outAt!) && accountIds.has(t.inAt!)) {
        reasons.push(`Entry ${t.income} is marked as income, but the same transfer leaves your linked account in entry ${t.out}. Money moved between your own accounts is not income: mark it as an own transfer.`);
      }
    }
  }
  for (const e of input.entries) {
    if (!KINDS.includes(e.kind) || !DIRECTIONS.includes(e.direction)) continue;
    if (seenIds.has(e.id)) {
      reasons.push(`Entry ${e.id} appears more than once in the ledger.`);
      continue;
    }
    seenIds.add(e.id);
    if (!accountIds.has(e.accountId)) {
      reasons.push(`Entry ${e.id} belongs to account "${shown(e.accountId)}", which is not one of your linked accounts.`);
      continue;
    }
    const occurred = us(e.occurredAt);
    if (Number.isNaN(occurred)) {
      reasons.push(`Entry ${e.id}: occurredAt is not a valid date with a Z or +HH:MM offset.`);
      continue;
    }
    const opened = openedAtById.get(e.accountId);
    if (opened && !Number.isNaN(opened.us) && occurred < opened.us) {
      reasons.push(`Entry ${e.id} is dated ${e.occurredAt}, before account "${opened.label}" was opened (${opened.raw}). That cannot be right.`);
      continue;
    }
    const sync = syncedById.get(e.accountId);
    if (sync && !Number.isNaN(sync.us) && occurred > sync.us) {
      reasons.push(`Entry ${e.id} is dated ${e.occurredAt}, after account "${sync.label}" was last synced (${sync.raw}), so that sync cannot have seen it. Sync the account again.`);
      continue;
    }
    const inYear = occurred >= periodStart && occurred < periodEnd;
    if (inYear && e.direction === "in" && e.kind === "other") {
      reasons.push(`Entry ${e.id} is not classified yet. Tell us whether it is income, a transfer between your own accounts, or a refund.`);
      continue;
    }
    if (e.kind !== "income" || e.direction !== "in" || backToSelf.has(e.id)) continue;
    if (!inYear) continue;
    if (occurred > asOfUs) {
      reasons.push(`Entry ${e.id} is dated ${e.occurredAt}, after ${input.asOf}.`);
      continue;
    }
    // An asset that cannot be valued refuses wherever it falls: a later sync would not make it countable.
    if (baseFor(rules, e.asset) === undefined) {
      reasons.push(`Entry ${e.id}: ${shown(e.asset)} cannot be valued yet. Only ${few(Object.keys(rules.valuation.assetBase))} can be valued today.`);
      continue;
    }
    // After the snapshot: another account's history is not proven up to here yet. Counted in the cutoff note.
    if (occurred > until || nothingProven) {
      notYetCounted++;
      continue;
    }
    // Absent means null or missing. Any other value is a malformed quote, reported as such below.
    if (e.fx.statutory === null || e.fx.statutory === undefined) {
      reasons.push(`Entry ${e.id} (${e.txHash}) has no official naira rate for its date.`);
      continue;
    }
    const q = e.fx.statutory;
    const qReason = checkStatutory(e, q, rules, asOfUs);
    if (qReason) {
      reasons.push(qReason);
      continue;
    }
    const txDate = localDate(occurred, rules.timezoneOffset);
    if (q.date !== txDate) {
      reasons.push(`Entry ${e.id}: the official rate is dated ${q.date} but the payment was on ${txDate}. Only a rate from the same day is accepted.`);
      continue;
    }
    // Absent means null or missing. Any other value (0, "", false) is a
    // malformed quote and is checked, never silently dropped.
    if (e.fx.economic !== null && e.fx.economic !== undefined) {
      const eReason = checkEconomic(e, e.fx.economic, rules, asOfUs);
      if (eReason) {
        reasons.push(eReason);
        continue;
      }
    }
    // The amount was checked with the entry's other fields.
    const amt = parseDec(e.amount);
    let rate: Dec;
    try {
      rate = parseDec(e.fx.statutory.ngnPerUnit);
    } catch {
      reasons.push(`Entry ${e.id}: the official naira rate is ${tooLongDec(e.fx.statutory.ngnPerUnit) ? `longer than ${MAX_DEC_LEN} characters` : "not a valid number"}.`);
      continue;
    }
    if (rate.n === 0n) {
      reasons.push(`Entry ${e.id}: the official naira rate is zero.`);
      continue;
    }
    parsed.push({ e, amt, rate });
  }

  let otherKobo: bigint | null = null;
  const scope = input.profile.incomeScope as Partial<Record<string, unknown>> | undefined;
  const SCOPE_MSG = "Tell us whether all your income for the year arrives in your linked accounts.";
  if (!scope || typeof scope.allIncomeInLinkedAccounts !== "boolean") {
    reasons.push(SCOPE_MSG);
  } else if (scope.allIncomeInLinkedAccounts === true) {
    const extra = Object.keys(scope).filter((k) => k !== "allIncomeInLinkedAccounts");
    if (extra.length > 0) {
      reasons.push(`${SCOPE_MSG} You said all income arrives in linked accounts, but also gave ${few(extra)}. Those contradict each other.`);
    }
  } else {
    const extra = Object.keys(scope).filter((k) => !["allIncomeInLinkedAccounts", "otherIncomeNgn", "otherIncomeNote"].includes(k));
    if (extra.length > 0) reasons.push(`Income scope has unknown field(s): ${few(extra)}.`);
    // Optional; blank counts as no note. Anything else that is not text is refused, never replaced.
    const note = scope.otherIncomeNote;
    if (note !== undefined && (typeof note !== "string" || [...note].length > MAX_NOTE_LEN)) {
      reasons.push(`The note on income from elsewhere must be text of at most ${MAX_NOTE_LEN} characters.`);
    }
    try {
      const d = parseTypedNaira(scope.otherIncomeNgn);
      if (d.scale > MAX_NAIRA_INPUT_DP) throw new RangeError("sub-kobo");
      otherKobo = toKobo(d);
    } catch {
      reasons.push(`${SCOPE_MSG} You said some income arrives elsewhere, so give that amount in naira with at most ${MAX_NAIRA_INPUT_DP} decimal places.`);
    }
  }

  let rentKobo: bigint | null = null;
  if (input.profile.annualRentNgn !== undefined) {
    try {
      const d = parseTypedNaira(input.profile.annualRentNgn);
      if (d.scale > MAX_NAIRA_INPUT_DP) throw new RangeError("sub-kobo");
      rentKobo = toKobo(d);
    } catch {
      reasons.push(`The annual rent in the profile is not a valid amount (naira with at most ${MAX_NAIRA_INPUT_DP} decimal places).`);
    }
  }

  if (reasons.length > 0) return refuse(reasons);

  // Income lines. Each line is rounded half up to kobo, then summed.
  const informational: Informational[] = [];
  const incomeLines: IncomeLine[] = [];
  let gross = 0n;
  // The assumptions behind each naira value travel with the result, so a
  // consumer that shows only the result still shows what qualifies it.
  const basisId = `${rules.valuation.id}:basis`;
  const assumed = new Set<string>();
  for (const { e, amt, rate } of parsed) {
    const q = e.fx.statutory!;
    const value = mulToKobo(amt, rate);
    gross += value;
    const assetId = `${rules.valuation.id}:assetBase:${e.asset}`;
    if (!assumed.has(assetId)) {
      if (assumed.size === 0) {
        informational.push({ kind: "valuation_basis", id: basisId, message: `Valuation basis (${rules.valuation.basis}): ${rules.valuation.note}` });
      }
      assumed.add(assetId);
      informational.push({ kind: "asset_assumption", id: assetId, message: rules.valuation.assetBaseNote });
    }
    const line: IncomeLine = {
      entryId: e.id,
      txHash: e.txHash,
      transferIndex: e.transferIndex,
      amount: e.amount,
      asset: e.asset,
      ngnPerUnit: q.ngnPerUnit,
      rateProvider: rules.valuation.statutoryProviders.find((p) => p.id === q.provider)!.name,
      ratePair: `${q.base}/${q.quote}`,
      rateDate: q.date,
      rateSourceUrl: q.sourceUrl,
      ruleId: rules.valuation.id,
      ngnValue: formatKobo(value),
      valuationBasis: rules.valuation.basis,
      assumptionIds: [basisId, assetId],
    };
    const ecq = e.fx.economic;
    if (ecq && ecq.date !== localDate(us(e.occurredAt), rules.timezoneOffset)) {
      informational.push({
        kind: "fx_gap_omitted",
        id: `fx_gap:${e.id}`, // prefixed, so an entry id can never equal a rule note's id
        message: `Entry ${e.id}: the market rate is dated ${ecq.date}, not the payment day, so the market value and gap are not shown.`,
      });
    } else if (ecq) {
      try {
        const econ = mulToKobo(amt, parseDec(ecq.ngnPerUnit));
        line.economicNgnValue = formatKobo(econ);
        line.economicQuote = { provider: ecq.provider, pair: `${ecq.base}/${ecq.quote}`, date: ecq.date, ngnPerUnit: ecq.ngnPerUnit, sourceUrl: ecq.sourceUrl };
        // The gap is a property of the two rates, not of the kobo-rounded line
        // values: on a tiny amount, rounding would distort it.
        const m = parseDec(ecq.ngnPerUnit);
        const scale = Math.max(rate.scale, m.scale);
        const sN = rate.n * 10n ** BigInt(scale - rate.scale);
        const mN = m.n * 10n ** BigInt(scale - m.scale);
        if (sN > 0n) {
          const diff = mN - sN;
          const abs = diff < 0n ? -diff : diff;
          const pct = formatRatio(abs * 100n, sN, 2);
          line.fxGapPct = diff < 0n && pct !== "0.00" ? `-${pct}` : pct;
        }
      } catch {
        // Unreachable: the economic quote was validated before valuation.
      }
    }
    incomeLines.push(line);
  }

  const declaredIncomeLines: DeclaredIncomeLine[] = [];
  if (otherKobo !== null) {
    const note = (scope as { otherIncomeNote?: string }).otherIncomeNote?.trim();
    declaredIncomeLines.push({
      label: note ? note : "Other income declared by you",
      amountNgn: formatKobo(otherKobo),
      source: "declared by you",
    });
    gross += otherKobo;
    informational.push({
      kind: "declared_income",
      // declared income is taxed as ordinary income, not under the virtual-asset rule
      id: rules.pit.id,
      message: `${rules.currency} ${formatKobo(otherKobo)} of your income was declared by you and was not verified on chain. It is included in the total.`,
    });
  }

  // Reliefs.
  const reliefs: { ruleId: string; label: string; amountNgn: string }[] = [];
  let reliefTotal = 0n;
  // Only the rules actually used: the income and valuation rules only when there is income on chain.
  const usedSources: SourceRef[] = incomeLines.length > 0 ? [toSource(rules.virtualAssetIncome), toSource(rules.valuation), toSource(rules.pit)] : [toSource(rules.pit)];
  if (rentKobo !== null) {
    const raw = koboTimesRate(rentKobo, parseDec(rules.rentRelief.rate));
    const cap = toKobo(parseDec(rules.rentRelief.capNgn));
    const capped = raw < cap ? raw : cap;
    // the relief applied, which is never more than the income it relieves, so gross minus reliefs is taxable
    const amount = capped < gross ? capped : gross;
    reliefTotal += amount;
    reliefs.push({ ruleId: rules.rentRelief.id, label: "Rent relief", amountNgn: formatKobo(amount) });
    usedSources.push(toSource(rules.rentRelief));
  }

  const taxable = gross > reliefTotal ? gross - reliefTotal : 0n;

  // Bands.
  const bands: BandResult[] = [];
  let totalTax = 0n;
  for (const b of rules.pit.bands) {
    const lo = toKobo(parseDec(b.from));
    const hi = b.to === null ? null : toKobo(parseDec(b.to));
    const top = hi === null || taxable < hi ? taxable : hi;
    const inBand = top > lo ? top - lo : 0n;
    const tax = koboTimesRate(inBand, parseDec(b.rate));
    totalTax += tax;
    bands.push({
      from: formatKobo(lo),
      to: hi === null ? null : formatKobo(hi),
      rate: b.rate,
      taxableInBand: formatKobo(inBand),
      taxInBand: formatKobo(tax),
      ruleId: b.id,
    });
    // each band's rule id resolves to a source: the income tax rule's own citation
    usedSources.push(toSource({ ...rules.pit, id: b.id }));
  }

  // Informational notes.
  informational.push({
    kind: "stamp_duty",
    id: rules.stampDuty.id,
    message: `Converting tokens to naira, or naira to tokens, may attract stamp duty (borne by the ${rules.stampDuty.borneBy}) at ${formatRatio(
      parseDec(rules.stampDuty.rate).n * 100n,
      10n ** BigInt(parseDec(rules.stampDuty.rate).scale),
      pctDp(rules.stampDuty.rate),
    )}%. It is not included in the tax total.`,
  });
  usedSources.push(toSource(rules.stampDuty));
  for (const n of rules.notModelled) {
    informational.push({ kind: "not_modelled", id: n.id, message: `${n.title}: ${n.reason}` });
    usedSources.push(toSource(n));
  }

  if (!wholeYear) {
    const later = notYetCounted === 0 ? "" : ` ${notYetCounted} later ${notYetCounted === 1 ? "payment is" : "payments are"} not included yet.`;
    informational.push({
      kind: "history_cutoff",
      id: "history_cutoff",
      message: nothingProven
        ? `This estimate counts ${otherKobo === null ? "no income" : "only the income you declared and none from your accounts"} yet: at least one of your accounts was last synced before ${input.taxYear} began. Sync it to include this year's income.${later}`
        : `This estimate counts income from your accounts up to ${untilRaw}, the oldest of your accounts' last syncs, so every account's history is complete up to then. Income after that is not counted yet${otherKobo === null ? "" : "; the income you declared is counted in full"}.${later}`,
    });
  }

  return {
    status: "ok",
    taxYear: input.taxYear,
    currency: rules.currency,
    grossIncomeNgn: formatKobo(gross),
    reliefs,
    taxableIncomeNgn: formatKobo(taxable),
    bands,
    totalTaxNgn: formatKobo(totalTax),
    effectiveRate: gross === 0n ? "0.0000" : formatRatio(totalTax, gross, 4),
    historyComplete: { from: yearStartRaw, until: untilRaw, wholeYear },
    incomeLines,
    declaredIncomeLines,
    informational,
    sources: usedSources,
    disclaimer: DISCLAIMER,
  };
}

/** Decimal places that show a rate as a percent exactly: at least 2, more if the rate needs them. */
function pctDp(rate: string): number {
  return Math.max(2, parseDec(rate).scale - 2);
}

/**
 * Stamp duty notice for the cash-out screen. Information only: it never
 * computes an amount and never deducts anything from the user's payout. Who
 * bears the duty and the notice's words come from the rule file, so correcting
 * the rule there corrects the notice. Never throws: rules it cannot read give a
 * refusal. Decided by Joshua on 2026-11-25 after review.
 */
export function stampDutyNotice(rules: R): StampDutyNotice {
  const refused = (why: string): StampDutyNotice => ({ status: "refused", reasons: [`The stamp duty notice cannot be shown: ${why}.`], disclaimer: DISCLAIMER });
  try {
    const sd = rules.stampDuty;
    if (!isObject(sd)) return refused("the rule file has no stamp duty rule");
    for (const f of ["id", "citation", "url", "notice"] as const) {
      if (!nonEmpty(sd[f])) return refused(`the stamp duty rule has no ${f}`);
    }
    if (!isHttps(sd.url)) return refused("the stamp duty rule's source is not an https link");
    if (!CONFIDENCES.includes(sd.confidence)) return refused("the stamp duty rule has no valid confidence");
    if (sd.borneBy !== "transferee" && sd.borneBy !== "transferor") return refused("the stamp duty rule does not say who bears the duty");
    if (!sd.notice.includes("{ratePct}")) return refused("the stamp duty notice has no place for the rate");
    let r: Dec;
    try {
      r = parseDec(sd.rate);
    } catch {
      return refused("the stamp duty rate is not a valid number");
    }
    const ratePct = formatRatio(r.n * 100n, 10n ** BigInt(r.scale), pctDp(sd.rate));
    return {
      status: "requires_review",
      ratePct,
      borneBy: sd.borneBy,
      message: `${sd.notice.split("{ratePct}").join(ratePct)} This needs review by a tax practitioner.`,
      ruleId: sd.id,
      source: toSource(sd),
    };
  } catch {
    return refused("the rule file could not be read");
  }
}
