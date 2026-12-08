// Response examples copied from the official CoinGecko docs (trimmed to the
// fields the parser reads). Not live captures: the onchain endpoints need a key.
// See test/fixtures/README.md.

// https://docs.coingecko.com/reference/token-info-contract-address
export const TOKEN_INFO_EXAMPLE = {
  data: {
    id: "solana_8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump",
    type: "token",
    attributes: {
      address: "8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump",
      name: "Wojak",
      symbol: "WOJAK",
      decimals: 6,
      coingecko_coin_id: "wojak-4",
      gt_score: 72.74778837438193,
      gt_verified: true,
      mint_authority: "no",
      freeze_authority: "no",
      is_honeypot: "unknown",
    },
  },
};

// https://docs.coingecko.com/reference/top-pools-contract-address
export const POOLS_EXAMPLE = {
  data: [
    {
      id: "eth_0x395f91b34aa34a477ce3bc6505639a821b286a62b1a164fc1887fa3a5ef713a5",
      type: "pool",
      attributes: {
        address: "0x395f91b34aa34a477ce3bc6505639a821b286a62b1a164fc1887fa3a5ef713a5",
        name: "USDC / USDT",
        volume_usd: { h24: "65665560.4792908" },
        reserve_in_usd: "545933958.0815",
      },
      relationships: {
        dex: { data: { id: "uniswap-v4-ethereum", type: "dex" } },
      },
    },
  ],
};
