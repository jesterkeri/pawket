import type { WalletResult } from "../mock";

export type { WalletResult };
export type WalletFailure = Extract<WalletResult, { ok: false }>;
export type SendResult = { ok: true; signature: string } | WalletFailure;
