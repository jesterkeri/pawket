import { dbReason, fail, isIsoDate, ok, session, type Result } from "./shared";

/** The Your week note is kept per week, keyed by the Monday the week starts on (its `weekOf` date). */
export async function getDigestNote(weekOf: string): Promise<Result<string>> {
  if (!isIsoDate(weekOf)) return fail("Choose a week.");
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("digest_notes").select("note").eq("week_of", weekOf).maybeSingle();
  if (error) return fail(dbReason(error, "loaded"));
  return ok((data as { note: string } | null)?.note ?? "");
}

/** Save the note for next week. An empty note removes it. */
export async function saveDigestNote(weekOf: string, note: string): Promise<Result<{ note: string }>> {
  if (!isIsoDate(weekOf)) return fail("Choose a week.");
  if (note.length > 1000) return fail("Keep the note under 1,000 characters.");
  const s = await session();
  if (!s.ok) return s;
  const { db, userId } = s.data;
  const { error } = note.trim()
    ? await db.from("digest_notes").upsert({ user_id: userId, week_of: weekOf, note, updated_at: new Date().toISOString() }, { onConflict: "user_id,week_of" })
    : await db.from("digest_notes").delete().eq("week_of", weekOf);
  if (error) return fail(dbReason(error, "saved"));
  return ok({ note: note.trim() ? note : "" });
}
