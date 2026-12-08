use anchor_lang::prelude::*;

use crate::allocate::FUNDED;

/// One per user. Holds the split, the targets and what each pocket holds. The money
/// itself sits in the vault, a token account only this program can move from, and (under
/// this code) only when the owner signs.
#[account]
#[derive(InitSpace)]
pub struct Profile {
    pub owner: Pubkey,
    pub mint: Pubkey,
    pub vault: Pubkey,
    /// Bills, Tax, Goals, Buffer, in basis points. Spend gets what is left.
    pub shares_bps: [u16; FUNDED],
    /// The order the user put the funded pockets in, for display on the Split page only:
    /// each pocket takes its share independently, so the order never changes a split.
    pub order: [u8; FUNDED],
    /// What Bills and Buffer aim to hold (u64::MAX: no target). Tax never fills, and
    /// Goals' target is its goals' targets, so their entries are unused.
    pub targets: [u64; FUNDED],
    /// Bills, Tax, Goals (every goal's savings added up), Buffer, Spend.
    pub balances: [u64; 5],
    pub next_goal_id: u32,
    /// Goals that exist now. Every split payment must name all of them, so none can be skipped.
    pub goal_count: u32,
    pub bump: u8,
    pub vault_bump: u8,
}

/// One saving goal. A locked goal (unlock_at in the future) cannot be emptied, moved
/// out of or unlocked early.
#[account]
#[derive(InitSpace)]
pub struct Goal {
    pub profile: Pubkey,
    pub id: u32,
    pub target: u64,
    pub saved: u64,
    /// Unix time the money becomes free. 0: flexible.
    pub unlock_at: i64,
    /// Whoever paid the account's rent gets it back when the goal is closed.
    pub rent_payer: Pubkey,
    pub bump: u8,
}

impl Goal {
    pub fn room(&self) -> u64 {
        self.target.saturating_sub(self.saved)
    }
    pub fn locked(&self, now: i64) -> bool {
        self.unlock_at > now
    }
}

pub const INVOICE_OPEN: u8 = 0;
pub const INVOICE_PAID: u8 = 1;
pub const INVOICE_CANCELLED: u8 = 2;

/// An invoice can be paid once, for exactly its amount, by anyone.
#[account]
#[derive(InitSpace)]
pub struct Invoice {
    pub profile: Pubkey,
    pub id: [u8; 16],
    pub amount: u64,
    pub status: u8,
    pub bump: u8,
    /// This invoice's own split (Bills, Tax, Goals, Buffer, in basis points), used instead of the
    /// profile's when it is paid. None: the profile's split at the time of payment.
    pub shares_bps: Option<[u16; FUNDED]>,
}
