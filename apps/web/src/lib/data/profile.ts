import type { CountryCode, CurrencyCode, Earner, FundedPocket, PocketKind } from "@/lib/mock";
import { dbReason, fail, ok, session, type Result } from "./shared";

/** What the app stores about the user. Profile (lib/mock) plus the settings that live on the Me, Tax and Split pages. */
export type StoredProfile = {
  country: CountryCode;
  currency: CurrencyCode;
  displayName: string | null;
  city: string | null;
  fundingOrder: FundedPocket[];
  splitShares: Record<PocketKind, number> | null;
  taxPercentOverride: number | null;
  earner: Earner;
  accountant: { name: string; email: string } | null;
  showLocal: boolean;
  remindInMarch: boolean;
  weeklyUpdate: boolean;
};

export type ProfileRow = {
  country: CountryCode;
  currency: CurrencyCode;
  display_name: string | null;
  city: string | null;
  funding_order: FundedPocket[];
  split_shares: Record<PocketKind, number> | null;
  tax_percent: number | null;
  earner: Earner;
  accountant_name: string | null;
  accountant_email: string | null;
  show_local: boolean;
  remind_in_march: boolean;
  weekly_update: boolean;
};

export const profileFromRow = (r: ProfileRow): StoredProfile => ({
  country: r.country,
  currency: r.currency,
  displayName: r.display_name,
  city: r.city,
  fundingOrder: r.funding_order,
  splitShares: r.split_shares,
  taxPercentOverride: r.tax_percent,
  earner: r.earner,
  accountant: r.accountant_name && r.accountant_email ? { name: r.accountant_name, email: r.accountant_email } : null,
  showLocal: r.show_local,
  remindInMarch: r.remind_in_march,
  weeklyUpdate: r.weekly_update,
});

/** Only the fields present in the patch become columns, so a save never overwrites what it did not mention. */
export function profilePatchToRow(p: Partial<StoredProfile>): Partial<ProfileRow> {
  const row: Partial<ProfileRow> = {};
  if (p.country !== undefined) row.country = p.country;
  if (p.currency !== undefined) row.currency = p.currency;
  if (p.displayName !== undefined) row.display_name = p.displayName;
  if (p.city !== undefined) row.city = p.city;
  if (p.fundingOrder !== undefined) row.funding_order = p.fundingOrder;
  if (p.splitShares !== undefined) row.split_shares = p.splitShares;
  if (p.taxPercentOverride !== undefined) row.tax_percent = p.taxPercentOverride;
  if (p.earner !== undefined) row.earner = p.earner;
  if (p.accountant !== undefined) {
    row.accountant_name = p.accountant?.name ?? null;
    row.accountant_email = p.accountant?.email ?? null;
  }
  if (p.showLocal !== undefined) row.show_local = p.showLocal;
  if (p.remindInMarch !== undefined) row.remind_in_march = p.remindInMarch;
  if (p.weeklyUpdate !== undefined) row.weekly_update = p.weeklyUpdate;
  return row;
}

/** The user's profile, or null data when they have not finished setup yet. */
export async function getProfile(): Promise<Result<StoredProfile | null>> {
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("profiles").select("*").eq("user_id", s.data.userId).maybeSingle();
  if (error) return fail(dbReason(error, "loaded"));
  return ok(data ? profileFromRow(data as ProfileRow) : null);
}

/** Create or update the profile. The first save must include country and currency. */
export async function saveProfile(patch: Partial<StoredProfile>): Promise<Result<StoredProfile>> {
  const row = profilePatchToRow(patch);
  if (Object.keys(row).length === 0) return fail("There was nothing to save.");
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("profiles").upsert({ ...row, user_id: s.data.userId }, { onConflict: "user_id" }).select("*").single();
  if (error) return fail(error.code === "23502" ? "Choose your country and currency first, then save." : dbReason(error, "saved"));
  return ok(profileFromRow(data as ProfileRow));
}
