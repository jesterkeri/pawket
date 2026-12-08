//! Pawket pockets. Each user's money sits in their own vault and is split into pockets
//! (Bills, Tax, Goals, Buffer, Spend) as it arrives. Under this code only the owner's
//! signature can move money out of a pocket or the vault. Anyone can pay in. The fee payer
//! is a separate account, so Pawket can cover fees and rent without touching the money.
//! While the program is upgradeable, its upgrade authority could replace this code: see
//! the README's trust model.

pub mod allocate;
pub mod error;
pub mod state;

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use allocate::{BILLS, BUFFER, FUNDED, GOALS, SPEND, TAX};
use error::PocketsError;
use state::*;

declare_id!("65fNUkFcqv13aAmqNJuCGUtCBiVWAsAYqsbKfnCmAgcM");

pub const PROFILE_SEED: &[u8] = b"profile";
pub const VAULT_SEED: &[u8] = b"vault";
pub const GOAL_SEED: &[u8] = b"goal";
pub const INVOICE_SEED: &[u8] = b"invoice";
/// The only mint a profile can hold. Mainnet (`mainnet` feature): Circle's USDC. Devnet: Pawket's
/// test dollars, a stand-in for USDC (6 decimals, no freeze authority) that Pawket gives testers
/// in the app, because Circle's devnet faucet cannot supply every tester (Joshua, 7 Dec).
#[cfg(not(feature = "mainnet"))]
pub const USDC_MINT: Pubkey = pubkey!("7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z");
#[cfg(feature = "mainnet")]
pub const USDC_MINT: Pubkey = pubkey!("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

/// Every split payment names every goal, so this keeps a payment within one transaction.
pub const MAX_GOALS: u32 = 16;

#[program]
pub mod pockets {
    use super::*;

    pub fn init_profile(ctx: Context<InitProfile>, shares_bps: [u16; FUNDED], order: [u8; FUNDED]) -> Result<()> {
        require!(allocate::valid_split(&shares_bps, &order), PocketsError::BadSplit);
        let p = &mut ctx.accounts.profile;
        p.owner = ctx.accounts.owner.key();
        p.mint = ctx.accounts.mint.key();
        p.vault = ctx.accounts.vault.key();
        p.shares_bps = shares_bps;
        p.order = order;
        p.targets = [u64::MAX; FUNDED];
        p.balances = [0; 5];
        p.next_goal_id = 0;
        p.goal_count = 0;
        p.bump = ctx.bumps.profile;
        p.vault_bump = ctx.bumps.vault;
        emit_cpi!(ProfileCreated { profile: p.key(), owner: p.owner, mint: p.mint, shares_bps, order });
        Ok(())
    }

    pub fn set_split(ctx: Context<OwnerOnly>, shares_bps: [u16; FUNDED], order: [u8; FUNDED]) -> Result<()> {
        require!(allocate::valid_split(&shares_bps, &order), PocketsError::BadSplit);
        let p = &mut ctx.accounts.profile;
        p.shares_bps = shares_bps;
        p.order = order;
        emit_cpi!(SplitChanged { profile: p.key(), shares_bps, order });
        Ok(())
    }

    /// What Bills and Buffer aim to hold, in USDC base units (u64::MAX: no target).
    pub fn set_targets(ctx: Context<OwnerOnly>, bills: u64, buffer: u64) -> Result<()> {
        let p = &mut ctx.accounts.profile;
        p.targets[BILLS] = bills;
        p.targets[BUFFER] = buffer;
        emit_cpi!(TargetsChanged { profile: p.key(), bills, buffer });
        Ok(())
    }

    /// `shares_bps`: this invoice's own split, if it should be shared out differently from the
    /// profile's default (which it does not change). Same rule: at most 100% in all.
    pub fn open_invoice(ctx: Context<OpenInvoice>, id: [u8; 16], amount: u64, shares_bps: Option<[u16; FUNDED]>) -> Result<()> {
        require!(amount > 0, PocketsError::ZeroAmount);
        require!(shares_bps.is_none_or(|s| allocate::valid_shares(&s)), PocketsError::BadSplit);
        let inv = &mut ctx.accounts.invoice;
        inv.profile = ctx.accounts.profile.key();
        inv.id = id;
        inv.amount = amount;
        inv.status = INVOICE_OPEN;
        inv.bump = ctx.bumps.invoice;
        inv.shares_bps = shares_bps;
        emit_cpi!(InvoiceOpened { profile: inv.profile, id, amount, shares_bps });
        Ok(())
    }

    /// The owner re-prices an open invoice (a local-currency invoice after the rate moves).
    pub fn set_invoice_amount(ctx: Context<OwnerInvoice>, amount: u64) -> Result<()> {
        require!(amount > 0, PocketsError::ZeroAmount);
        let inv = &mut ctx.accounts.invoice;
        require!(inv.status == INVOICE_OPEN, PocketsError::InvoiceNotOpen);
        inv.amount = amount;
        emit_cpi!(InvoiceRepriced { profile: inv.profile, id: inv.id, amount });
        Ok(())
    }

    pub fn cancel_invoice(ctx: Context<OwnerInvoice>) -> Result<()> {
        let inv = &mut ctx.accounts.invoice;
        require!(inv.status == INVOICE_OPEN, PocketsError::InvoiceNotOpen);
        inv.status = INVOICE_CANCELLED;
        emit_cpi!(InvoiceCancelled { profile: inv.profile, id: inv.id });
        Ok(())
    }

    /// Anyone pays an open invoice, once, for exactly its amount. Every one of the owner's goals
    /// goes in remaining_accounts, writable, in goal id order.
    pub fn pay_invoice<'info>(ctx: Context<'info, PayInvoice<'info>>, amount: u64) -> Result<()> {
        let inv = &mut ctx.accounts.invoice;
        require!(inv.status == INVOICE_OPEN, PocketsError::InvoiceNotOpen);
        require!(amount == inv.amount, PocketsError::WrongAmount);
        inv.status = INVOICE_PAID;
        let (id, shares) = (Some(inv.id), inv.shares_bps);
        let event = receive(&mut ctx.accounts.pay, ctx.remaining_accounts, amount, true, id, shares)?;
        emit_cpi!(event);
        Ok(())
    }

    /// Anyone pays in without an invoice (the permanent pay link, or the owner sorting
    /// money that arrived in their wallet). Only the owner can skip the split
    /// (`use_split: false` puts it all in Spend); anyone else's payment is always split.
    pub fn deposit<'info>(ctx: Context<'info, Deposit<'info>>, amount: u64, use_split: bool) -> Result<()> {
        let a = &mut ctx.accounts.pay;
        let use_split = use_split || a.payer.key() != a.profile.owner;
        let event = receive(a, ctx.remaining_accounts, amount, use_split, None, None)?;
        emit_cpi!(event);
        Ok(())
    }

    /// The owner moves money out of a pocket to a token account whose authority is the owner's
    /// address. Sending to someone else is this plus an ordinary token transfer, signed
    /// together. For a smart-wallet owner, the money is spendable only if that wallet can sign
    /// token transfers; see the README's trust model for what is and is not tested.
    pub fn withdraw(ctx: Context<Withdraw>, pocket: u8, amount: u64) -> Result<()> {
        require!(amount > 0, PocketsError::ZeroAmount);
        let pocket = pocket as usize;
        require!(pocket != GOALS && pocket <= SPEND, PocketsError::BadPocket);
        let p = &mut ctx.accounts.profile;
        p.balances[pocket] = p.balances[pocket].checked_sub(amount).ok_or(PocketsError::NotEnough)?;
        let owner = p.owner;
        let seeds: &[&[u8]] = &[PROFILE_SEED, owner.as_ref(), &[p.bump]];
        token::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.vault.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.to.to_account_info(),
                    authority: ctx.accounts.profile.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            ctx.accounts.mint.decimals,
        )?;
        emit_cpi!(Withdrawn { profile: ctx.accounts.profile.key(), pocket: pocket as u8, to: ctx.accounts.to.key(), amount });
        Ok(())
    }

    /// The owner moves money between pockets (not Goals: use fund_goal and release_goal).
    pub fn move_between(ctx: Context<OwnerOnly>, from: u8, to: u8, amount: u64) -> Result<()> {
        require!(amount > 0, PocketsError::ZeroAmount);
        let (from, to) = (from as usize, to as usize);
        require!(from != to && from != GOALS && to != GOALS && from <= SPEND && to <= SPEND, PocketsError::BadPocket);
        let p = &mut ctx.accounts.profile;
        p.balances[from] = p.balances[from].checked_sub(amount).ok_or(PocketsError::NotEnough)?;
        p.balances[to] = p.balances[to].checked_add(amount).ok_or(PocketsError::Overflow)?;
        emit_cpi!(Moved { profile: p.key(), from: from as u8, to: to as u8, amount });
        Ok(())
    }

    /// A new goal. `unlock_at` 0 is flexible; a future time locks it until then.
    pub fn create_goal(ctx: Context<CreateGoal>, target: u64, unlock_at: i64) -> Result<()> {
        let p = &mut ctx.accounts.profile;
        require!(p.goal_count < MAX_GOALS, PocketsError::TooManyGoals);
        let g = &mut ctx.accounts.goal;
        g.profile = p.key();
        g.id = p.next_goal_id;
        g.target = target;
        g.saved = 0;
        g.unlock_at = unlock_at;
        g.rent_payer = ctx.accounts.payer.key();
        g.bump = ctx.bumps.goal;
        p.next_goal_id = p.next_goal_id.checked_add(1).ok_or(PocketsError::Overflow)?;
        p.goal_count += 1;
        emit_cpi!(GoalCreated { profile: p.key(), goal: g.id, target, unlock_at });
        Ok(())
    }

    /// Change a goal's target or date. A locked goal's date can only move later.
    pub fn update_goal(ctx: Context<OwnerGoal>, target: u64, unlock_at: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let g = &mut ctx.accounts.goal;
        require!(!g.locked(now) || unlock_at >= g.unlock_at, PocketsError::LockShortened);
        g.target = target;
        g.unlock_at = unlock_at;
        emit_cpi!(GoalUpdated { profile: g.profile, goal: g.id, target, unlock_at });
        Ok(())
    }

    /// The owner moves money from a pocket into a goal.
    pub fn fund_goal(ctx: Context<OwnerGoal>, from: u8, amount: u64) -> Result<()> {
        require!(amount > 0, PocketsError::ZeroAmount);
        let from = from as usize;
        require!(from != GOALS && from <= SPEND, PocketsError::BadPocket);
        let p = &mut ctx.accounts.profile;
        let g = &mut ctx.accounts.goal;
        p.balances[from] = p.balances[from].checked_sub(amount).ok_or(PocketsError::NotEnough)?;
        p.balances[GOALS] = p.balances[GOALS].checked_add(amount).ok_or(PocketsError::Overflow)?;
        g.saved = g.saved.checked_add(amount).ok_or(PocketsError::Overflow)?;
        emit_cpi!(GoalMoved { profile: p.key(), goal: g.id, pocket: from as u8, amount, into_goal: true });
        Ok(())
    }

    /// The owner moves money from a goal back to Spend. Refused while the goal is locked.
    pub fn release_goal(ctx: Context<OwnerGoal>, amount: u64) -> Result<()> {
        require!(amount > 0, PocketsError::ZeroAmount);
        let now = Clock::get()?.unix_timestamp;
        let p = &mut ctx.accounts.profile;
        let g = &mut ctx.accounts.goal;
        require!(!g.locked(now), PocketsError::GoalLocked);
        g.saved = g.saved.checked_sub(amount).ok_or(PocketsError::NotEnough)?;
        p.balances[GOALS] = p.balances[GOALS].checked_sub(amount).ok_or(PocketsError::Overflow)?;
        p.balances[SPEND] = p.balances[SPEND].checked_add(amount).ok_or(PocketsError::Overflow)?;
        emit_cpi!(GoalMoved { profile: p.key(), goal: g.id, pocket: SPEND as u8, amount, into_goal: false });
        Ok(())
    }

    /// Deletes a goal; what it held goes to Spend, and its rent back to whoever paid it.
    /// Refused while it is locked and holds money.
    pub fn close_goal(ctx: Context<CloseGoal>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &mut ctx.accounts.profile;
        let g = &ctx.accounts.goal;
        require!(g.saved == 0 || !g.locked(now), PocketsError::GoalLocked);
        p.balances[GOALS] = p.balances[GOALS].checked_sub(g.saved).ok_or(PocketsError::Overflow)?;
        p.balances[SPEND] = p.balances[SPEND].checked_add(g.saved).ok_or(PocketsError::Overflow)?;
        p.goal_count -= 1;
        if g.saved > 0 {
            emit_cpi!(GoalMoved { profile: p.key(), goal: g.id, pocket: SPEND as u8, amount: g.saved, into_goal: false });
        }
        emit_cpi!(GoalClosed { profile: p.key(), goal: g.id });
        Ok(())
    }

    /// Money sent straight to the vault (not through this program) is added to Spend, as one total:
    /// such transfers have no event of their own, so the `Reconciled` event carries no sender or time.
    pub fn reconcile(ctx: Context<Reconcile>) -> Result<()> {
        let p = &mut ctx.accounts.profile;
        let mut held: u64 = 0;
        for b in p.balances {
            held = held.checked_add(b).ok_or(PocketsError::Overflow)?;
        }
        let surplus = ctx.accounts.vault.amount.saturating_sub(held);
        if surplus > 0 {
            p.balances[SPEND] = p.balances[SPEND].checked_add(surplus).ok_or(PocketsError::Overflow)?;
            emit_cpi!(Reconciled { profile: p.key(), amount: surplus });
        }
        Ok(())
    }
}

/// Takes `amount` from the payer into the vault and books it to the pockets. Returns the
/// event for the caller to emit by self-CPI: a payer can fill the logs, not inner instructions.
fn receive<'info>(a: &mut PayIn<'info>, goal_infos: &'info [AccountInfo<'info>], amount: u64, use_split: bool, invoice: Option<[u8; 16]>, invoice_shares: Option<[u16; FUNDED]>) -> Result<PaymentSplit> {
    require!(amount > 0, PocketsError::ZeroAmount);
    let profile_key = a.profile.key();
    let p = &mut a.profile;

    // The goals to fill: this profile's, each once, in id order.
    let mut goals: Vec<Account<'info, Goal>> = Vec::with_capacity(goal_infos.len());
    for info in goal_infos {
        require!(info.is_writable, PocketsError::BadGoal);
        let g = Account::<Goal>::try_from(info).map_err(|_| PocketsError::BadGoal)?;
        require!(g.profile == profile_key, PocketsError::BadGoal);
        if let Some(prev) = goals.last() {
            require!(g.id > prev.id, PocketsError::BadGoal);
        }
        goals.push(g);
    }

    let mut parts = [0u64; FUNDED];
    let mut goal_fills = Vec::new();
    let spend;
    if use_split {
        // With every goal named (ids increasing, so each once), the Goals share cannot be skipped.
        require!(goals.len() == p.goal_count as usize, PocketsError::MissingGoals);
        let goal_rooms: Vec<u64> = goals.iter().map(|g| g.room()).collect();
        let goals_room = goal_rooms.iter().fold(0u64, |acc, r| acc.saturating_add(*r));
        let room = [
            p.targets[BILLS].saturating_sub(p.balances[BILLS]),
            u64::MAX, // Tax never fills.
            goals_room,
            p.targets[BUFFER].saturating_sub(p.balances[BUFFER]),
        ];
        let (got, rest) = allocate::split(amount, &invoice_shares.unwrap_or(p.shares_bps), &room);
        parts = got;
        spend = rest;
        for (g, add) in goals.iter_mut().zip(allocate::fill_goals(parts[GOALS], &goal_rooms)) {
            if add > 0 {
                g.saved = g.saved.checked_add(add).ok_or(PocketsError::Overflow)?;
                g.exit(&crate::ID)?;
                goal_fills.push(GoalFill { goal: g.id, amount: add });
            }
        }
    } else {
        spend = amount;
    }
    for i in 0..FUNDED {
        p.balances[i] = p.balances[i].checked_add(parts[i]).ok_or(PocketsError::Overflow)?;
    }
    p.balances[SPEND] = p.balances[SPEND].checked_add(spend).ok_or(PocketsError::Overflow)?;

    token::transfer_checked(
        CpiContext::new(
            a.token_program.key(),
            TransferChecked {
                from: a.payer_token.to_account_info(),
                mint: a.mint.to_account_info(),
                to: a.vault.to_account_info(),
                authority: a.payer.to_account_info(),
            },
        ),
        amount,
        a.mint.decimals,
    )?;

    Ok(PaymentSplit {
        profile: profile_key,
        invoice,
        payer: a.payer.key(),
        amount,
        bills: parts[BILLS],
        tax: parts[TAX],
        goals: parts[GOALS],
        buffer: parts[BUFFER],
        spend,
        goal_fills,
    })
}

/* ------------------------------------------------------------------ accounts */

#[event_cpi]
#[derive(Accounts)]
pub struct InitProfile<'info> {
    /// Pays rent and fees only (Pawket's sponsor, or the user).
    #[account(mut)]
    pub payer: Signer<'info>,
    pub owner: Signer<'info>,
    #[account(init, payer = payer, space = 8 + Profile::INIT_SPACE, seeds = [PROFILE_SEED, owner.key().as_ref()], bump)]
    pub profile: Account<'info, Profile>,
    #[account(address = USDC_MINT @ PocketsError::WrongMint)]
    pub mint: Account<'info, Mint>,
    #[account(init, payer = payer, seeds = [VAULT_SEED, profile.key().as_ref()], bump, token::mint = mint, token::authority = profile)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct OwnerOnly<'info> {
    pub owner: Signer<'info>,
    #[account(mut, has_one = owner, seeds = [PROFILE_SEED, owner.key().as_ref()], bump = profile.bump, constraint = profile.mint == USDC_MINT @ PocketsError::WrongMint)]
    pub profile: Account<'info, Profile>,
}

#[event_cpi]
#[derive(Accounts)]
#[instruction(id: [u8; 16])]
pub struct OpenInvoice<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub owner: Signer<'info>,
    #[account(has_one = owner, seeds = [PROFILE_SEED, owner.key().as_ref()], bump = profile.bump, constraint = profile.mint == USDC_MINT @ PocketsError::WrongMint)]
    pub profile: Account<'info, Profile>,
    #[account(init, payer = payer, space = 8 + Invoice::INIT_SPACE, seeds = [INVOICE_SEED, profile.key().as_ref(), id.as_ref()], bump)]
    pub invoice: Account<'info, Invoice>,
    pub system_program: Program<'info, System>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct OwnerInvoice<'info> {
    pub owner: Signer<'info>,
    #[account(has_one = owner, seeds = [PROFILE_SEED, owner.key().as_ref()], bump = profile.bump, constraint = profile.mint == USDC_MINT @ PocketsError::WrongMint)]
    pub profile: Account<'info, Profile>,
    #[account(mut, has_one = profile, seeds = [INVOICE_SEED, profile.key().as_ref(), invoice.id.as_ref()], bump = invoice.bump)]
    pub invoice: Account<'info, Invoice>,
}

/// The accounts every payment in uses.
#[derive(Accounts)]
pub struct PayIn<'info> {
    /// Whoever pays: signs for their own token account.
    pub payer: Signer<'info>,
    // Compared with the pinned mint here, before `mint` itself is checked, so a wrong mint on either side is WrongMint.
    #[account(mut, constraint = payer_token.mint == USDC_MINT @ PocketsError::WrongMint, token::authority = payer)]
    pub payer_token: Account<'info, TokenAccount>,
    #[account(mut, seeds = [PROFILE_SEED, profile.owner.as_ref()], bump = profile.bump, has_one = mint @ PocketsError::WrongMint, has_one = vault, constraint = profile.mint == USDC_MINT @ PocketsError::WrongMint)]
    pub profile: Account<'info, Profile>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    /// Pinned on every path that moves tokens, not only at init, so a profile left holding any
    /// other mint (made before a pin change) can neither take payments nor pay out.
    #[account(address = USDC_MINT @ PocketsError::WrongMint)]
    pub mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct PayInvoice<'info> {
    pub pay: PayIn<'info>,
    // The seeds include the paid profile, so an invoice of another profile is refused here (ConstraintSeeds).
    #[account(mut, seeds = [INVOICE_SEED, pay.profile.key().as_ref(), invoice.id.as_ref()], bump = invoice.bump)]
    pub invoice: Account<'info, Invoice>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct Deposit<'info> {
    pub pay: PayIn<'info>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct Withdraw<'info> {
    pub owner: Signer<'info>,
    #[account(mut, has_one = owner, has_one = mint @ PocketsError::WrongMint, has_one = vault, seeds = [PROFILE_SEED, owner.key().as_ref()], bump = profile.bump, constraint = profile.mint == USDC_MINT @ PocketsError::WrongMint)]
    pub profile: Account<'info, Profile>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    #[account(address = USDC_MINT @ PocketsError::WrongMint)]
    pub mint: Account<'info, Mint>,
    /// A token account whose SPL authority is the owner's address. Whether a smart-wallet owner can then
    /// spend from it depends on that wallet program; see the README trust model.
    #[account(mut, constraint = to.mint == USDC_MINT @ PocketsError::WrongMint, token::authority = owner)]
    pub to: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct CreateGoal<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub owner: Signer<'info>,
    #[account(mut, has_one = owner, seeds = [PROFILE_SEED, owner.key().as_ref()], bump = profile.bump, constraint = profile.mint == USDC_MINT @ PocketsError::WrongMint)]
    pub profile: Account<'info, Profile>,
    #[account(init, payer = payer, space = 8 + Goal::INIT_SPACE, seeds = [GOAL_SEED, profile.key().as_ref(), &profile.next_goal_id.to_le_bytes()], bump)]
    pub goal: Account<'info, Goal>,
    pub system_program: Program<'info, System>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct OwnerGoal<'info> {
    pub owner: Signer<'info>,
    #[account(mut, has_one = owner, seeds = [PROFILE_SEED, owner.key().as_ref()], bump = profile.bump, constraint = profile.mint == USDC_MINT @ PocketsError::WrongMint)]
    pub profile: Account<'info, Profile>,
    #[account(mut, has_one = profile, seeds = [GOAL_SEED, profile.key().as_ref(), &goal.id.to_le_bytes()], bump = goal.bump)]
    pub goal: Account<'info, Goal>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct CloseGoal<'info> {
    pub owner: Signer<'info>,
    #[account(mut, has_one = owner, seeds = [PROFILE_SEED, owner.key().as_ref()], bump = profile.bump, constraint = profile.mint == USDC_MINT @ PocketsError::WrongMint)]
    pub profile: Account<'info, Profile>,
    #[account(mut, close = rent_payer, has_one = profile, has_one = rent_payer, seeds = [GOAL_SEED, profile.key().as_ref(), &goal.id.to_le_bytes()], bump = goal.bump)]
    pub goal: Account<'info, Goal>,
    /// CHECK: only receives the goal's rent back; `has_one` ties it to who paid it.
    #[account(mut)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct Reconcile<'info> {
    pub owner: Signer<'info>,
    #[account(mut, has_one = owner, has_one = vault, seeds = [PROFILE_SEED, owner.key().as_ref()], bump = profile.bump, constraint = profile.mint == USDC_MINT @ PocketsError::WrongMint)]
    pub profile: Account<'info, Profile>,
    #[account(constraint = vault.mint == USDC_MINT @ PocketsError::WrongMint)]
    pub vault: Account<'info, TokenAccount>,
}

/* -------------------------------------------------------------------- events */

#[event]
pub struct PaymentSplit {
    pub profile: Pubkey,
    pub invoice: Option<[u8; 16]>,
    pub payer: Pubkey,
    pub amount: u64,
    pub bills: u64,
    pub tax: u64,
    pub goals: u64,
    pub buffer: u64,
    pub spend: u64,
    /// What each goal received out of `goals`, in goal id order.
    pub goal_fills: Vec<GoalFill>,
}

/// One goal's part of a payment's Goals share (they add up to PaymentSplit.goals).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq, Eq)]
pub struct GoalFill {
    pub goal: u32,
    pub amount: u64,
}

#[event]
pub struct InvoiceOpened {
    pub profile: Pubkey,
    pub id: [u8; 16],
    pub amount: u64,
    /// The invoice's own split, if it has one.
    pub shares_bps: Option<[u16; FUNDED]>,
}

#[event]
pub struct InvoiceRepriced {
    pub profile: Pubkey,
    pub id: [u8; 16],
    pub amount: u64,
}

#[event]
pub struct InvoiceCancelled {
    pub profile: Pubkey,
    pub id: [u8; 16],
}

#[event]
pub struct SplitChanged {
    pub profile: Pubkey,
    pub shares_bps: [u16; FUNDED],
    pub order: [u8; FUNDED],
}

#[event]
pub struct Withdrawn {
    pub profile: Pubkey,
    pub pocket: u8,
    pub to: Pubkey,
    pub amount: u64,
}

#[event]
pub struct Moved {
    pub profile: Pubkey,
    pub from: u8,
    pub to: u8,
    pub amount: u64,
}

#[event]
pub struct GoalMoved {
    pub profile: Pubkey,
    pub goal: u32,
    /// Where the money came from (into a goal) or went to (out of one).
    pub pocket: u8,
    pub amount: u64,
    pub into_goal: bool,
}

#[event]
pub struct GoalClosed {
    pub profile: Pubkey,
    pub goal: u32,
}

/// A new profile: the Activity history shows it as "Pockets set up".
#[event]
pub struct ProfileCreated {
    pub profile: Pubkey,
    pub owner: Pubkey,
    pub mint: Pubkey,
    pub shares_bps: [u16; FUNDED],
    pub order: [u8; FUNDED],
}

/// Bills and Buffer targets as set (u64::MAX: no target).
#[event]
pub struct TargetsChanged {
    pub profile: Pubkey,
    pub bills: u64,
    pub buffer: u64,
}

#[event]
pub struct GoalCreated {
    pub profile: Pubkey,
    pub goal: u32,
    pub target: u64,
    /// 0: flexible; otherwise locked until this time.
    pub unlock_at: i64,
}

/// A goal's target and unlock time as they now stand.
#[event]
pub struct GoalUpdated {
    pub profile: Pubkey,
    pub goal: u32,
    pub target: u64,
    pub unlock_at: i64,
}

#[event]
pub struct Reconciled {
    pub profile: Pubkey,
    pub amount: u64,
}
