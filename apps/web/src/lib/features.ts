// Feature switches. "locked" = the screens exist (mock data) but the feature is switched off for the
// hackathon: it shows a "Coming soon" state and its actions are disabled. The build agent keeps these
// locked until Joshua says otherwise (see FRONTEND_SCOPE.md in the hackathon folder).
export type FeatureState = "on" | "locked";

export type FeatureKey = "card" | "debts" | "milestones" | "escrow" | "transfer" | "receiveLocal" | "agent" | "yield" | "referrals";

export const FEATURES: Record<FeatureKey, FeatureState> = {
  card: "locked", // Pawket debit card (pays subscriptions and payments; card-issuing partner)
  debts: "locked", // debt management
  milestones: "locked", // milestone payments on invoices (freelancers: a project paid in parts)
  escrow: "locked", // escrow for buying and selling between people, like Binance P2P (its own page, /escrow)
  transfer: "locked", // send money at the live exchange rate (payout partner for banks)
  receiveLocal: "locked", // receive in your own currency, converted to USDC (virtual-account partner)
  agent: "locked", // Pawket agent (chat + proactive insights)
  yield: "locked", // opt-in yield on savings through a Solana lending protocol (the user's own wallet deposits; Pawket never holds it)
  referrals: "locked", // invite friends; rewards when they get their first payment
};

export const isOn = (f: FeatureKey) => FEATURES[f] === "on";
