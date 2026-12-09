import { dbReason, fail, ok, session, type Result } from "./shared";

/** The user's Solana wallet address, or null data when none has been created yet. */
export async function getWalletAddress(): Promise<Result<string | null>> {
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("wallets").select("address").maybeSingle();
  if (error) return fail(dbReason(error, "loaded"));
  return ok((data as { address: string } | null)?.address ?? null);
}

/** Remember the address of the wallet just created. A base58 Solana address is 32 to 44 characters. */
export async function saveWalletAddress(address: string): Promise<Result<{ address: string }>> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return fail("That doesn't look like a Solana wallet address.");
  const s = await session();
  if (!s.ok) return s;
  const { error } = await s.data.db.from("wallets").upsert({ user_id: s.data.userId, address }, { onConflict: "user_id" });
  if (error) return fail(dbReason(error, "saved"));
  return ok({ address });
}

/** Token ids the user chose to hide. Hiding is local to Pawket; nothing happens on chain. */
export async function listHiddenTokens(): Promise<Result<string[]>> {
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("hidden_tokens").select("token_id");
  if (error) return fail(dbReason(error, "loaded"));
  return ok((data as { token_id: string }[]).map((r) => r.token_id));
}

export async function hideToken(tokenId: string): Promise<Result<{ id: string }>> {
  if (!tokenId.trim()) return fail("We couldn't tell which token that is.");
  const s = await session();
  if (!s.ok) return s;
  const { error } = await s.data.db.from("hidden_tokens").upsert({ user_id: s.data.userId, token_id: tokenId }, { onConflict: "user_id,token_id" });
  if (error) return fail(dbReason(error, "saved"));
  return ok({ id: tokenId });
}

export async function unhideToken(tokenId: string): Promise<Result<{ id: string }>> {
  const s = await session();
  if (!s.ok) return s;
  const { error } = await s.data.db.from("hidden_tokens").delete().eq("token_id", tokenId);
  if (error) return fail(dbReason(error, "saved"));
  return ok({ id: tokenId });
}
