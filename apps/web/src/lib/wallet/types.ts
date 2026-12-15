import type { WalletResult } from "../mock";

export type { WalletResult };
export type WalletFailure = Extract<WalletResult, { ok: false }>;
/** `tooLarge`: the instructions did not fit one transaction, so nothing was sent and fewer of them may. */
export type SendResult = { ok: true; signature: string } | (WalletFailure & { tooLarge?: true });
