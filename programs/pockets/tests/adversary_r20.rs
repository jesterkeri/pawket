//! Adversary round 20 against the pockets program (LiteSVM). Build first (see README):
//! `cargo-build-sbf --manifest-path programs/pockets/Cargo.toml --sbf-out-dir target/deploy`
#![allow(dead_code)]

use anchor_lang::{
    prelude::{Clock, Pubkey},
    solana_program::{instruction::{AccountMeta, Instruction}, program_pack::Pack, system_program},
    AccountDeserialize, InstructionData, ToAccountMetas,
};
use anchor_spl::token::spl_token;
use litesvm::LiteSVM;
use pockets::{accounts as acc, instruction as ix, state::*};
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

const USDC: u64 = 1_000_000;
const SHARES: [u16; 4] = [4000, 1500, 1000, 500];
const ORDER: [u8; 4] = [0, 1, 2, 3];
type R = Result<(), litesvm::types::FailedTransactionMetadata>;

struct T {
    svm: LiteSVM,
    sponsor: Keypair,
    owner: Keypair,
    mint: Pubkey,
    profile: Pubkey,
    vault: Pubkey,
}

fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &pockets::ID).0
}

impl T {
    /// `prefund`: a stranger sends lamports to the profile and vault PDAs before init.
    fn new(prefund: bool) -> T {
        let mut svm = LiteSVM::new();
        let bytes = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/deploy/pockets.so"));
        svm.add_program(pockets::ID, bytes).unwrap();
        let sponsor = Keypair::new();
        svm.airdrop(&sponsor.pubkey(), 100_000_000_000).unwrap();
        let owner = Keypair::new();
        let mint = pockets::USDC_MINT;
        let mut data = vec![0u8; spl_token::state::Mint::LEN];
        spl_token::state::Mint { mint_authority: Some(sponsor.pubkey()).into(), supply: 0, decimals: 6, is_initialized: true, freeze_authority: None.into() }
            .pack_into_slice(&mut data);
        set_token_account(&mut svm, mint, data);
        let profile = pda(&[pockets::PROFILE_SEED, owner.pubkey().as_ref()]);
        let vault = pda(&[pockets::VAULT_SEED, profile.as_ref()]);
        if prefund {
            svm.airdrop(&profile, 1).unwrap();
            svm.airdrop(&vault, 1).unwrap();
        }
        let mut t = T { svm, sponsor, owner, mint, profile, vault };
        t.init_profile().expect("init_profile");
        t
    }

    fn init_profile(&mut self) -> R {
        let i = Instruction::new_with_bytes(
            pockets::ID,
            &ix::InitProfile { shares_bps: SHARES, order: ORDER }.data(),
            acc::InitProfile {
                payer: self.sponsor.pubkey(),
                owner: self.owner.pubkey(),
                profile: self.profile,
                mint: self.mint,
                vault: self.vault,
                token_program: spl_token::ID,
                system_program: system_program::ID,
                event_authority: event_authority(),
                program: pockets::ID,
            }
            .to_account_metas(None),
        );
        let owner = self.owner.insecure_clone();
        self.send(i, &[&owner])
    }

    fn send(&mut self, i: Instruction, signers: &[&Keypair]) -> R {
        self.svm.expire_blockhash();
        let msg = Message::new_with_blockhash(&[i], Some(&self.sponsor.pubkey()), &self.svm.latest_blockhash());
        let mut all: Vec<&Keypair> = vec![&self.sponsor];
        all.extend(signers.iter().filter(|k| k.pubkey() != self.sponsor.pubkey()));
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &all).unwrap();
        self.svm.send_transaction(tx).map(|_| ())
    }

    fn wallet(&mut self, owner: &Pubkey, amount: u64) -> Pubkey {
        let key = Keypair::new().pubkey();
        let mut data = vec![0u8; spl_token::state::Account::LEN];
        spl_token::state::Account {
            mint: self.mint,
            owner: *owner,
            amount,
            delegate: None.into(),
            state: spl_token::state::AccountState::Initialized,
            is_native: None.into(),
            delegated_amount: 0,
            close_authority: None.into(),
        }
        .pack_into_slice(&mut data);
        set_token_account(&mut self.svm, key, data);
        key
    }

    fn token_balance(&self, key: &Pubkey) -> u64 {
        spl_token::state::Account::unpack(&self.svm.get_account(key).unwrap().data).unwrap().amount
    }

    fn profile(&self) -> Profile {
        read(&self.svm, &self.profile)
    }

    fn pay_in(&self, payer: &Pubkey, payer_token: Pubkey) -> acc::PayIn {
        acc::PayIn { payer: *payer, payer_token, profile: self.profile, vault: self.vault, mint: self.mint, token_program: spl_token::ID }
    }

    fn invoice_key(&self, id: [u8; 16]) -> Pubkey {
        pda(&[pockets::INVOICE_SEED, self.profile.as_ref(), id.as_ref()])
    }

    fn open_invoice(&mut self, id: [u8; 16], amount: u64) -> R {
        self.open_invoice_with(id, amount, None)
    }

    fn open_invoice_with(&mut self, id: [u8; 16], amount: u64, shares_bps: Option<[u16; 4]>) -> R {
        let invoice = self.invoice_key(id);
        let i = Instruction::new_with_bytes(
            pockets::ID,
            &ix::OpenInvoice { id, amount, shares_bps }.data(),
            acc::OpenInvoice { payer: self.sponsor.pubkey(), owner: self.owner.pubkey(), profile: self.profile, invoice, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None),
        );
        let owner = self.owner.insecure_clone();
        self.send(i, &[&owner])
    }

    fn pay_invoice(&mut self, payer: &Keypair, from: Pubkey, id: [u8; 16], amount: u64, goals: &[Pubkey]) -> R {
        let mut metas = acc::PayInvoice { pay: self.pay_in(&payer.pubkey(), from), invoice: self.invoice_key(id), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
        metas.extend(goals.iter().map(|g| AccountMeta::new(*g, false)));
        self.send(Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount }.data(), metas), &[payer])
    }

    fn owner_ix(&mut self, data: Vec<u8>, metas: Vec<AccountMeta>) -> R {
        let owner = self.owner.insecure_clone();
        self.send(Instruction::new_with_bytes(pockets::ID, &data, metas), &[&owner])
    }

    fn owner_only(&self) -> Vec<AccountMeta> {
        acc::OwnerOnly { owner: self.owner.pubkey(), profile: self.profile, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)
    }

    fn goal_key(&self, id: u32) -> Pubkey {
        pda(&[pockets::GOAL_SEED, self.profile.as_ref(), &id.to_le_bytes()])
    }

    fn create_goal(&mut self, target: u64, unlock_at: i64) -> R {
        let goal = self.goal_key(self.profile().next_goal_id);
        let metas = acc::CreateGoal { payer: self.sponsor.pubkey(), owner: self.owner.pubkey(), profile: self.profile, goal, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
        self.owner_ix(ix::CreateGoal { target, unlock_at }.data(), metas)
    }

    fn deposit(&mut self, payer: &Keypair, from: Pubkey, amount: u64, use_split: bool, goals: &[Pubkey]) -> R {
        let mut metas = acc::Deposit { pay: self.pay_in(&payer.pubkey(), from), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
        metas.extend(goals.iter().map(|g| AccountMeta::new(*g, false)));
        self.send(Instruction::new_with_bytes(pockets::ID, &ix::Deposit { amount, use_split }.data(), metas), &[payer])
    }

    fn now(&self) -> i64 {
        self.svm.get_sysvar::<Clock>().unix_timestamp
    }

    fn warp_to(&mut self, t: i64) {
        let mut c = self.svm.get_sysvar::<Clock>();
        c.unix_timestamp = t;
        self.svm.set_sysvar(&c);
    }
}

fn set_token_account(svm: &mut LiteSVM, key: Pubkey, data: Vec<u8>) {
    let lamports = svm.minimum_balance_for_rent_exemption(data.len());
    svm.set_account(key, solana_account::Account { lamports, data, owner: spl_token::ID, executable: false, rent_epoch: 0 }.into()).unwrap();
}

fn read<A: AccountDeserialize>(svm: &LiteSVM, key: &Pubkey) -> A {
    A::try_deserialize(&mut &svm.get_account(key).unwrap().data[..]).unwrap()
}

/// The PDA a payment signs its event with (`emit_cpi!`).
fn event_authority() -> Pubkey {
    Pubkey::find_program_address(&[b"__event_authority"], &pockets::ID).0
}

/// A token account for `mint` owned by `owner`, holding `amount`: not the profile's vault.
fn decoy(t: &mut T, owner: &Pubkey, amount: u64) -> Pubkey {
    t.wallet(owner, amount)
}


fn raw(t: &mut T, data: Vec<u8>, metas: Vec<AccountMeta>, signers: &[&Keypair]) -> R {
    t.send(Instruction::new_with_bytes(pockets::ID, &data, metas), signers)
}

impl T {
    /// Sends and returns every event of type E the transaction recorded as self-CPI instruction data.
    fn events_of<E: anchor_lang::Event + anchor_lang::Discriminator>(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> Vec<E> {
        self.svm.expire_blockhash();
        let msg = Message::new_with_blockhash(ixs, Some(&self.sponsor.pubkey()), &self.svm.latest_blockhash());
        let mut all: Vec<&Keypair> = vec![&self.sponsor];
        all.extend(signers.iter().filter(|k| k.pubkey() != self.sponsor.pubkey()));
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &all).unwrap();
        let meta = self.svm.send_transaction(tx).unwrap_or_else(|e| panic!("tx failed: {:?}\n{}", e.err, e.meta.logs.join("\n")));
        meta.inner_instructions
            .iter()
            .flatten()
            .filter(|i| i.instruction.data.starts_with(anchor_lang::event::EVENT_IX_TAG_LE))
            .filter(|i| &i.instruction.data[8..16] == E::DISCRIMINATOR)
            .map(|i| E::deserialize(&mut &i.instruction.data[16..]).unwrap())
            .collect()
    }

    fn deposit_ix(&self, payer: &Keypair, from: Pubkey, amount: u64, goals: &[Pubkey]) -> Instruction {
        let mut metas = acc::Deposit { pay: self.pay_in(&payer.pubkey(), from), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
        metas.extend(goals.iter().map(|g| AccountMeta::new(*g, false)));
        Instruction::new_with_bytes(pockets::ID, &ix::Deposit { amount, use_split: true }.data(), metas)
    }
}



fn assert_code(r: R, e: pockets::error::PocketsError, what: &str) {
    let err = r.expect_err(&format!("{what} was accepted"));
    let want = format!("Custom({})", anchor_lang::error::ERROR_CODE_OFFSET + e as u32);
    assert!(format!("{:?}", err.err).contains(&want), "{what}: want {want}, got {:?}\nlogs: {:#?}", err.err, err.meta.logs);
}

/// A profile whose Spend holds 100 USDC (the owner's own unsplit deposit), so every move has money.
fn funded() -> T {
    let mut t = T::new(false);
    let owner = t.owner.insecure_clone();
    let from = t.wallet(&owner.pubkey(), 100 * USDC);
    t.deposit(&owner, from, 100 * USDC, false, &[]).unwrap();
    t
}

const ID: [u8; 16] = [7; 16];

/// Spec: "Every money movement and settings change emits an event with exactly the values that
/// changed" and README "Settings events carry the values as they now stand: ... `SplitChanged`".
/// set_split's event carries both the shares and the order, and no existing test reads the
/// order back from the event (they only read the profile).
/// Mutant killed: `order: [0; FUNDED]` in set_split's `SplitChanged`.
#[test]
fn set_split_event_carries_the_new_order_and_shares() {
    let mut t = T::new(false);
    let shares = [1200, 3400, 560, 7];
    let order = [3, 1, 0, 2];
    let i = Instruction::new_with_bytes(pockets::ID, &ix::SetSplit { shares_bps: shares, order }.data(), t.owner_only());
    let owner = t.owner.insecure_clone();
    let evs = t.events_of::<pockets::SplitChanged>(&[i], &[&owner]);
    assert_eq!(evs.len(), 1);
    assert_eq!(evs[0].profile, t.profile);
    assert_eq!(evs[0].shares_bps, shares);
    assert_eq!(evs[0].order, order);
}

/// Spec: error.rs `MissingGoals`, "A payment must name every one of the owner's goals", and
/// state.rs Profile.goal_count, "Every split payment must name all of them". The count check in
/// `receive` is an equality: naming a goal that the profile's goal_count does not account for is
/// refused too, not only naming too few. With honest state the two cannot differ, so this
/// plants goal_count = 0 next to a real goal account.
/// Mutant killed: `goals.len() >= p.goal_count` in receive.
#[test]
fn naming_more_goals_than_goal_count_is_missing_goals() {
    use pockets::error::PocketsError::MissingGoals;
    let mut t = T::new(false);
    t.create_goal(10 * USDC, 0).unwrap();
    let goal = t.goal_key(0);
    let mut acct = t.svm.get_account(&t.profile).unwrap();
    // Profile layout after the 8 byte discriminator: owner, mint, vault (96), shares_bps (8),
    // order (4), targets (32), balances (40), next_goal_id (4), goal_count (4), bump, vault_bump.
    let off = 8 + 96 + 8 + 4 + 32 + 40 + 4;
    assert_eq!(u32::from_le_bytes(acct.data[off..off + 4].try_into().unwrap()), 1, "offset of goal_count");
    acct.data[off..off + 4].copy_from_slice(&0u32.to_le_bytes());
    t.svm.set_account(t.profile, acct).unwrap();
    let payer = Keypair::new();
    let from = t.wallet(&payer.pubkey(), 10 * USDC);
    t.open_invoice(ID, 10 * USDC).unwrap();
    assert_code(t.pay_invoice(&payer, from, ID, 10 * USDC, &[goal]), MissingGoals, "a goal beyond goal_count");
}

/// Spec: lib.rs MAX_GOALS doc, "Every split payment names every goal, so this keeps a payment
/// within one transaction." A payment that fills all 16 goals at once, paying an invoice with a
/// signing client and a separate fee payer, must fit the 1232 byte packet limit and the default
/// 200,000 compute unit budget (no compute budget instruction), or a user at the cap cannot be paid.
#[test]
fn a_payment_naming_all_sixteen_goals_fits_one_transaction() {
    let mut t = T::new(false);
    let mut goals = vec![];
    for _ in 0..16 {
        t.create_goal(USDC, 0).unwrap();
        goals.push(t.goal_key(t.profile().next_goal_id - 1));
    }
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    t.open_invoice(ID, 1_000 * USDC).unwrap();
    let mut metas = acc::PayInvoice { pay: t.pay_in(&client.pubkey(), from), invoice: t.invoice_key(ID), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    metas.extend(goals.iter().map(|g| AccountMeta::new(*g, false)));
    let i = Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount: 1_000 * USDC }.data(), metas);
    t.svm.expire_blockhash();
    let msg = Message::new_with_blockhash(&[i], Some(&t.sponsor.pubkey()), &t.svm.latest_blockhash());
    let size = 1 + 64 * 2 + msg.serialize().len();
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[&t.sponsor, &client]).unwrap();
    let meta = t.svm.send_transaction(tx).unwrap_or_else(|e| panic!("tx failed: {:?}\n{}", e.err, e.meta.logs.join("\n")));
    eprintln!("size {size} cu {}", meta.compute_units_consumed);
    assert!(size <= 1232, "transaction is {size} bytes");
    assert!(meta.compute_units_consumed <= 200_000, "{} compute units", meta.compute_units_consumed);
    assert_eq!(t.profile().balances[2], 16 * USDC);
}

/// Spec: "Strangers can only pay in" and "Payments (pay_invoice, deposit) split by the shares";
/// lib.rs deposit doc, "Only the owner can skip the split (`use_split: false` puts it all in
/// Spend); anyone else's payment is always split." No test had a stranger send `use_split: false`.
/// Without the `payer != owner` override a stranger could choose where the owner's money goes
/// (everything into Spend, bypassing Bills, Tax and Buffer shares).
/// Mutant killed: `let use_split = use_split;` in deposit.
#[test]
fn a_strangers_deposit_is_split_even_when_it_asks_not_to_be() {
    let mut t = T::new(false);
    let stranger = Keypair::new();
    let from = t.wallet(&stranger.pubkey(), 100 * USDC);
    t.deposit(&stranger, from, 100 * USDC, false, &[]).unwrap();
    // 40% Bills, 15% Tax, 5% Buffer; Goals' 10% has no goal to fill, so it joins Spend's 30%.
    assert_eq!(t.profile().balances, [40 * USDC, 15 * USDC, 0, 5 * USDC, 40 * USDC]);
    // The owner may skip the split.
    let owner = t.owner.insecure_clone();
    let own = t.wallet(&owner.pubkey(), 100 * USDC);
    t.deposit(&owner, own, 100 * USDC, false, &[]).unwrap();
    assert_eq!(t.profile().balances, [40 * USDC, 15 * USDC, 0, 5 * USDC, 140 * USDC]);
}

/// Spec: "Every money movement and settings change emits an event with exactly the values that
/// changed"; state.rs `PaymentSplit`. A payment that fills every part gets one event whose
/// five parts are the profile's own bookings, each under its own name. No existing test read the
/// event's `buffer`: it could carry the Goals part (or any other) unnoticed.
/// Mutant killed: `buffer: parts[GOALS]` in receive's PaymentSplit.
#[test]
fn payment_event_carries_each_part_under_its_own_name() {
    let mut t = T::new(false);
    t.create_goal(1_000 * USDC, 0).unwrap();
    let goal = t.goal_key(0);
    let payer = Keypair::new();
    let from = t.wallet(&payer.pubkey(), 1_000 * USDC);
    let before = t.profile().balances;
    let i = t.deposit_ix(&payer, from, 1_000 * USDC, &[goal]);
    let evs = t.events_of::<pockets::PaymentSplit>(&[i], &[&payer]);
    assert_eq!(evs.len(), 1);
    let e = &evs[0];
    assert_eq!((e.profile, e.invoice, e.payer, e.amount), (t.profile, None, payer.pubkey(), 1_000 * USDC));
    // Shares 40/15/10/5 and Spend the rest (30%).
    assert_eq!((e.bills, e.tax, e.goals, e.buffer, e.spend), (400 * USDC, 150 * USDC, 100 * USDC, 50 * USDC, 300 * USDC));
    assert_eq!(e.goal_fills, vec![pockets::GoalFill { goal: 0, amount: 100 * USDC }]);
    let after = t.profile().balances;
    let moved: Vec<u64> = (0..5).map(|i| after[i] - before[i]).collect();
    assert_eq!(moved, vec![e.bills, e.tax, e.goals, e.buffer, e.spend]);
}

/// Spec: lib.rs set_split, "at most 100% in all" and "the order names each funded pocket once"
/// (allocate::valid_split), error.rs `BadSplit`. init_profile's refusal is tested, set_split's
/// was not: a profile could be re-split to 150% or to an order that repeats a pocket.
/// Mutant killed: `allocate::valid_split(..)` replaced by `true` in set_split.
#[test]
fn set_split_refuses_a_bad_split_with_bad_split() {
    use pockets::error::PocketsError::BadSplit;
    let mut t = T::new(false);
    let before = t.profile();
    let r = t.owner_ix(ix::SetSplit { shares_bps: [5000, 5000, 1, 0], order: ORDER }.data(), t.owner_only());
    assert_code(r, BadSplit, "shares adding up to 100.01%");
    let r = t.owner_ix(ix::SetSplit { shares_bps: SHARES, order: [0, 1, 1, 3] }.data(), t.owner_only());
    assert_code(r, BadSplit, "an order that repeats a pocket");
    let r = t.owner_ix(ix::SetSplit { shares_bps: SHARES, order: [0, 1, 2, 4] }.data(), t.owner_only());
    assert_code(r, BadSplit, "an order that names Spend");
    let after = t.profile();
    assert_eq!((after.shares_bps, after.order), (before.shares_bps, before.order));
    // Exactly 100% is allowed.
    t.owner_ix(ix::SetSplit { shares_bps: [5000, 5000, 0, 0], order: ORDER }.data(), t.owner_only()).unwrap();
    assert_eq!(t.profile().shares_bps, [5000, 5000, 0, 0]);
}

/// Spec: README "`TargetsChanged` (Bills and Buffer targets)" and lib.rs, "Every ... settings
/// change emits an event with exactly the values that changed". With two different targets the
/// event must name Bills' as `bills` and Buffer's as `buffer`.
/// Mutant killed: `bills: buffer, buffer: bills` in set_targets' `TargetsChanged`.
#[test]
fn set_targets_event_names_bills_and_buffer_correctly() {
    let mut t = T::new(false);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::SetTargets { bills: 123 * USDC, buffer: 456 * USDC }.data(), t.owner_only());
    let owner = t.owner.insecure_clone();
    let evs = t.events_of::<pockets::TargetsChanged>(&[i], &[&owner]);
    assert_eq!(evs.len(), 1);
    assert_eq!((evs[0].profile, evs[0].bills, evs[0].buffer), (t.profile, 123 * USDC, 456 * USDC));
    let p = t.profile();
    assert_eq!((p.targets[0], p.targets[3]), (123 * USDC, 456 * USDC));
}

/// A token account of a mint that is not Pawket's (made on the spot), owned by `owner`.
fn foreign_token_account(t: &mut T, owner: &Pubkey, amount: u64) -> Pubkey {
    let fake = Keypair::new().pubkey();
    let mut data = vec![0u8; spl_token::state::Mint::LEN];
    spl_token::state::Mint { mint_authority: None.into(), supply: amount, decimals: 6, is_initialized: true, freeze_authority: None.into() }.pack_into_slice(&mut data);
    set_token_account(&mut t.svm, fake, data);
    let key = Keypair::new().pubkey();
    let mut data = vec![0u8; spl_token::state::Account::LEN];
    spl_token::state::Account { mint: fake, owner: *owner, amount, delegate: None.into(), state: spl_token::state::AccountState::Initialized, is_native: None.into(), delegated_amount: 0, close_authority: None.into() }
        .pack_into_slice(&mut data);
    set_token_account(&mut t.svm, key, data);
    key
}

fn assert_anchor_code(r: R, e: anchor_lang::error::ErrorCode, what: &str) {
    let err = r.expect_err(&format!("{what} was accepted"));
    let want = format!("Custom({})", e as u32);
    assert!(format!("{:?}", err.err).contains(&want), "{what}: want {want}, got {:?}\nlogs: {:#?}", err.err, err.meta.logs);
}

/// Spec: lib.rs PayIn and Withdraw account constraints, `token::mint = mint` on the payer's and
/// on the destination token account: a token account of another mint is refused by the program's
/// own constraint (Anchor's ConstraintTokenMint), before any token CPI. The SPL token program
/// would also refuse the transfer later, with a different error, so the constraint is only seen
/// by checking which error comes back.
/// Mutants killed: `token::mint = mint` removed from `PayIn.payer_token` and from `Withdraw.to`.
#[test]
fn a_token_account_of_another_mint_is_refused_by_the_constraint_not_the_token_program() {
    use anchor_lang::error::ErrorCode::ConstraintTokenMint;
    let mut t = funded();
    let owner = t.owner.insecure_clone();
    let stranger = Keypair::new();
    let bad_from = foreign_token_account(&mut t, &stranger.pubkey(), 50 * USDC);
    assert_anchor_code(t.deposit(&stranger, bad_from, 10 * USDC, true, &[]), ConstraintTokenMint, "a deposit from a foreign-mint account");
    let bad_to = foreign_token_account(&mut t, &owner.pubkey(), 0);
    let metas = acc::Withdraw { owner: owner.pubkey(), profile: t.profile, vault: t.vault, mint: t.mint, to: bad_to, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.owner_ix(ix::Withdraw { pocket: 4, amount: USDC }.data(), metas);
    assert_anchor_code(r, ConstraintTokenMint, "a withdrawal to a foreign-mint account");
}

/// An invoice that does not belong to the profile being paid is refused and nothing moves. (Another
/// profile's invoice is open, with the right amount.) The invoice's seeds include the paid profile, so
/// Anchor's seeds check refuses it (ConstraintSeeds); a named `constraint` behind it could never fire and
/// was removed (changed with that fix: this test first expected the dead constraint's InvoiceNotOpen).
#[test]
fn another_profiles_invoice_is_refused_by_its_seeds() {
    let mut t = T::new(false);
    // A second profile in the same chain, with an open invoice.
    let owner2 = Keypair::new();
    let profile2 = pda(&[pockets::PROFILE_SEED, owner2.pubkey().as_ref()]);
    let vault2 = pda(&[pockets::VAULT_SEED, profile2.as_ref()]);
    let i = Instruction::new_with_bytes(
        pockets::ID,
        &ix::InitProfile { shares_bps: SHARES, order: ORDER }.data(),
        acc::InitProfile { payer: t.sponsor.pubkey(), owner: owner2.pubkey(), profile: profile2, mint: t.mint, vault: vault2, token_program: spl_token::ID, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }
            .to_account_metas(None),
    );
    t.send(i, &[&owner2]).unwrap();
    let inv2 = pda(&[pockets::INVOICE_SEED, profile2.as_ref(), ID.as_ref()]);
    let i = Instruction::new_with_bytes(
        pockets::ID,
        &ix::OpenInvoice { id: ID, amount: 10 * USDC, shares_bps: None }.data(),
        acc::OpenInvoice { payer: t.sponsor.pubkey(), owner: owner2.pubkey(), profile: profile2, invoice: inv2, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None),
    );
    t.send(i, &[&owner2]).unwrap();
    // Pay profile 1 (the T's own) naming profile 2's invoice.
    let payer = Keypair::new();
    let from = t.wallet(&payer.pubkey(), 10 * USDC);
    let metas = acc::PayInvoice { pay: t.pay_in(&payer.pubkey(), from), invoice: inv2, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.send(Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount: 10 * USDC }.data(), metas), &[&payer]);
    let err = r.expect_err("another profile's invoice was accepted");
    let want = format!("Custom({})", anchor_lang::error::ErrorCode::ConstraintSeeds as u32);
    assert!(format!("{:?}", err.err).contains(&want), "another profile's invoice: want {want}, got {:?}", err.err);
    assert_eq!(t.token_balance(&from), 10 * USDC);
    let inv: Invoice = read(&t.svm, &inv2);
    assert_eq!(inv.status, INVOICE_OPEN);
}
