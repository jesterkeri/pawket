// Feature switches. "locked" = the screens exist (mock data) but the feature is switched off for the
// hackathon: it shows a "Coming soon" state and its actions are disabled. The build agent keeps these
// locked until Joshua says otherwise (see FRONTEND_SCOPE.md in the hackathon folder).
export type FeatureState = "on" | "locked";

export type FeatureKey = "card" | "debts" | "escrow" | "transfer" | "receiveLocal" | "agent";

export const FEATURES: Record<FeatureKey, FeatureState> = {
  card: "locked", // Pawket debit card (pays subscriptions and payments; card-issuing partner)
  debts: "locked", // debt management
  escrow: "locked", // escrow and milestone payments
  transfer: "locked", // send money at the live exchange rate (payout partner for banks)
  receiveLocal: "locked", // receive in your own currency, converted to USDC (virtual-account partner)
  agent: "locked", // Pawket agent (chat + proactive insights)
};

export const isOn = (f: FeatureKey) => FEATURES[f] === "on";
