import type { BookGroup } from "@/lib/mock";
import { dbReason, fail, isMoney, ok, session, type Result } from "./shared";

export type BookLimits = Record<BookGroup, number | null>;

type LimitRow = { book_group: BookGroup; monthly_limit: number };

/** A limit per group; null where the user set none. */
export function limitsFromRows(rows: LimitRow[]): BookLimits {
  const limits: BookLimits = { needs: null, wants: null, culture: null, unexpected: null };
  for (const r of rows) limits[r.book_group] = r.monthly_limit;
  return limits;
}

export async function getBookLimits(): Promise<Result<BookLimits>> {
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("book_limits").select("book_group, monthly_limit");
  if (error) return fail(dbReason(error, "loaded"));
  return ok(limitsFromRows(data as LimitRow[]));
}

/** Set a monthly limit for one group, or pass null to remove it. */
export async function saveBookLimit(group: BookGroup, limit: number | null): Promise<Result<{ group: BookGroup; limit: number | null }>> {
  if (limit !== null && !isMoney(limit)) return fail("Enter a limit of zero or more, or leave it empty for none.");
  const s = await session();
  if (!s.ok) return s;
  const { db, userId } = s.data;
  const { error } =
    limit === null
      ? await db.from("book_limits").delete().eq("book_group", group)
      : await db.from("book_limits").upsert({ user_id: userId, book_group: group, monthly_limit: limit }, { onConflict: "user_id,book_group" });
  if (error) return fail(dbReason(error, "saved"));
  return ok({ group, limit });
}
