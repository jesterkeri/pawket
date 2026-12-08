// A request body read with a size cap and a deadline, so a client that stalls or sends too much
// cannot hold a route open or fill its memory. Shared by the public POST routes.

/** The body as text, read at most `maxBytes` and `deadlineMs`; null past either, and the rest is never read. */
export async function readBody(request: Request, maxBytes: number, deadlineMs: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), deadlineMs)));
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), late]);
      if (next === "late") return null;
      if (next.done) break;
      size += next.value.length;
      if (size > maxBytes) return null;
      chunks.push(next.value);
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    reader.cancel().catch(() => {});
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return new TextDecoder().decode(all);
}
