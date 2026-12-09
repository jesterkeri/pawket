import type { ArrivalKind, BookGroup } from "@/lib/mock";
import { dbReason, fail, ok, session, type Result } from "./shared";

/** What the user said about one payment, keyed by its transaction signature. */
export type ActivityTag = {
  signature: string;
  /** "What was it for?" */
  what: string | null;
  /** The Book group (Needs, Wants, Culture, Unexpected). */
  group: BookGroup | null;
  /** How a "Money arrived" payment was sorted. */
  sortedAs: ArrivalKind | null;
};

export type TagRow = { signature: string; what: string | null; book_group: BookGroup | null; sorted_as: ArrivalKind | null };

export const tagFromRow = (r: TagRow): ActivityTag => ({ signature: r.signature, what: r.what, group: r.book_group, sortedAs: r.sorted_as });

/** Every tag the user has saved. The chain gives the payments; this adds what the user said about them. */
export async function listActivityTags(): Promise<Result<ActivityTag[]>> {
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("activity_tags").select("signature, what, book_group, sorted_as");
  if (error) return fail(dbReason(error, "loaded"));
  return ok((data as TagRow[]).map(tagFromRow));
}

/** Only the fields you pass change; the others on that payment are kept. */
async function saveTag(signature: string, patch: Partial<Omit<TagRow, "signature">>): Promise<Result<ActivityTag>> {
  if (!signature.trim()) return fail("We couldn't tell which payment that is.");
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db
    .from("activity_tags")
    .upsert({ ...patch, user_id: s.data.userId, signature, updated_at: new Date().toISOString() }, { onConflict: "user_id,signature" })
    .select("signature, what, book_group, sorted_as")
    .single();
  if (error) return fail(dbReason(error, "saved"));
  return ok(tagFromRow(data as TagRow));
}

/** "What was it for?" text, with the Book group it maps to when there is one. */
export function saveWhatItWasFor(signature: string, what: string, group?: BookGroup): Promise<Result<ActivityTag>> {
  if (!what.trim()) return Promise.resolve(fail("Write what it was for, or skip it."));
  return saveTag(signature, { what: what.trim(), ...(group ? { book_group: group } : {}) });
}

/** Put a payment from Spend into a Book group (the To sort list). */
export const saveBookGroup = (signature: string, group: BookGroup) => saveTag(signature, { book_group: group });

/** How a "Money arrived" payment was sorted: work, own, refund or other. */
export const saveSortedAs = (signature: string, kind: ArrivalKind) => saveTag(signature, { sorted_as: kind });
