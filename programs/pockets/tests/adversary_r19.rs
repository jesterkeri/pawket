//! Adversary round 19 against the pockets program (LiteSVM). Build first (see README):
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

/// Spec: error.rs `ZeroAmount`, "The amount must be more than zero". withdraw, move_between,
/// fund_goal, release_goal and open_invoice each check it first, but no test sent a zero
/// to them (the other zero checks, in receive and set_invoice_amount, are tested). Without the
/// check a zero withdrawal succeeds and records a `Withdrawn` event for nothing, a zero move
/// records a `Moved` event, and a zero invoice is opened that can never be paid.
/// Mutants killed: the `require!(amount > 0, ZeroAmount)` removed from each of those five.
#[test]
fn a_zero_amount_is_zero_amount_on_every_instruction_that_takes_one() {
    use pockets::error::PocketsError::ZeroAmount;
    let mut t = funded();
    t.create_goal(10 * USDC, 0).unwrap(); // flexible
    let later = t.now() + 1_000_000;
    t.create_goal(10 * USDC, later).unwrap(); // locked
    let (open_goal, locked_goal) = (t.goal_key(0), t.goal_key(1));
    let to = t.wallet(&t.owner.pubkey(), 0);
    let before = t.profile().balances;

    let metas = acc::Withdraw { owner: t.owner.pubkey(), profile: t.profile, vault: t.vault, mint: t.mint, to, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.owner_ix(ix::Withdraw { pocket: 4, amount: 0 }.data(), metas);
    assert_code(r, ZeroAmount, "withdraw of 0");

    let r = t.owner_ix(ix::MoveBetween { from: 4, to: 0, amount: 0 }.data(), t.owner_only());
    assert_code(r, ZeroAmount, "move_between of 0");

    for goal in [open_goal, locked_goal] {
        let metas = acc::OwnerGoal { owner: t.owner.pubkey(), profile: t.profile, goal, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
        let r = t.owner_ix(ix::FundGoal { from: 4, amount: 0 }.data(), metas.clone());
        assert_code(r, ZeroAmount, "fund_goal of 0");
        let r = t.owner_ix(ix::ReleaseGoal { amount: 0 }.data(), metas);
        assert_code(r, ZeroAmount, "release_goal of 0");
    }

    let r = t.open_invoice([9; 16], 0);
    assert_code(r, ZeroAmount, "open_invoice of 0");

    assert_eq!(t.profile().balances, before);
    assert_eq!(t.token_balance(&to), 0);
}

/// Spec: lib.rs PayIn doc, "Whoever pays: signs for their own token account", and the constraint
/// `token::authority = payer`. A payer who is only a delegate of someone else's token account
/// (SPL `approve`) does not pay from "their own" account: the payment is refused and no money
/// moves, so a delegation to a stranger cannot be spent into the owner's pockets either.
/// Mutant killed: `token::authority = payer` removed from `PayIn.payer_token` (the SPL transfer
/// then succeeds through the delegate).
#[test]
fn a_payer_who_is_only_a_delegate_does_not_pay_from_someone_elses_account() {
    let mut t = T::new(false);
    let victim = Keypair::new();
    let delegate = Keypair::new();
    let from = Keypair::new().pubkey();
    let mut data = vec![0u8; spl_token::state::Account::LEN];
    spl_token::state::Account {
        mint: t.mint,
        owner: victim.pubkey(),
        amount: 50 * USDC,
        delegate: Some(delegate.pubkey()).into(),
        state: spl_token::state::AccountState::Initialized,
        is_native: None.into(),
        delegated_amount: 50 * USDC,
        close_authority: None.into(),
    }
    .pack_into_slice(&mut data);
    set_token_account(&mut t.svm, from, data);
    t.open_invoice([3; 16], 10 * USDC).unwrap();

    assert!(t.deposit(&delegate, from, 10 * USDC, true, &[]).is_err(), "a delegate paid in from the delegator's account");
    assert!(t.pay_invoice(&delegate, from, [3; 16], 10 * USDC, &[]).is_err(), "a delegate paid an invoice from the delegator's account");
    assert_eq!(t.token_balance(&from), 50 * USDC);
    assert_eq!(t.token_balance(&t.vault), 0);
    assert_eq!(t.profile().balances, [0; 5]);
    // The account's own owner can still pay from it.
    t.deposit(&victim, from, 10 * USDC, true, &[]).unwrap();
    assert_eq!(t.token_balance(&t.vault), 10 * USDC);
}

/// Spec: error.rs `BadSplit`, "The shares add up to more than 100%, or the order does not name each
/// pocket once". set_split and open_invoice are tested for it; init_profile was not.
/// Mutant killed: `BadSplit` swapped for another error in init_profile.
#[test]
fn init_profile_refuses_a_bad_split_with_bad_split() {
    let mut t = T::new(false);
    let sponsor = t.sponsor.insecure_clone();
    for (shares, order) in [([10_000u16, 1, 0, 0], ORDER), ([u16::MAX; 4], ORDER), (SHARES, [0u8, 0, 1, 2]), (SHARES, [0u8, 1, 2, 4])] {
        let newcomer = Keypair::new();
        let profile = pda(&[pockets::PROFILE_SEED, newcomer.pubkey().as_ref()]);
        let vault = pda(&[pockets::VAULT_SEED, profile.as_ref()]);
        let i = Instruction::new_with_bytes(
            pockets::ID,
            &ix::InitProfile { shares_bps: shares, order }.data(),
            acc::InitProfile { payer: sponsor.pubkey(), owner: newcomer.pubkey(), profile, mint: t.mint, vault, token_program: spl_token::ID, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }
                .to_account_metas(None),
        );
        assert_code(t.send(i, &[&newcomer]), pockets::error::PocketsError::BadSplit, &format!("init_profile with {shares:?} {order:?}"));
        assert!(t.svm.get_account(&profile).is_none_or(|a| a.data.is_empty()), "a profile was created");
    }
}

/// Spec: error.rs `InvoiceNotOpen`, "The invoice is not open"; lib.rs cancel_invoice. Cancelling an
/// invoice that is paid or already cancelled names that error (set_invoice_amount's is tested).
/// Also error.rs `ZeroAmount` for set_invoice_amount and for a payment of 0 (deposit), whose
/// codes no test checked.
/// Mutants killed: `InvoiceNotOpen` swapped in cancel_invoice; `ZeroAmount` swapped in
/// set_invoice_amount and in receive.
#[test]
fn invoice_and_payment_named_errors() {
    use pockets::error::PocketsError::*;
    let mut t = T::new(false);
    let owner = t.owner.insecure_clone();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 100 * USDC);
    t.open_invoice([1; 16], 5 * USDC).unwrap();
    t.open_invoice([2; 16], 5 * USDC).unwrap();
    t.pay_invoice(&client, from, [1; 16], 5 * USDC, &[]).unwrap();
    let ometas = |t: &T, id: [u8; 16]| acc::OwnerInvoice { owner: t.owner.pubkey(), profile: t.profile, invoice: t.invoice_key(id), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);

    let m = ometas(&t, [1; 16]);
    assert_code(t.owner_ix(ix::CancelInvoice {}.data(), m), InvoiceNotOpen, "cancel of a paid invoice");
    let m = ometas(&t, [2; 16]);
    assert_code(t.owner_ix(ix::SetInvoiceAmount { amount: 0 }.data(), m.clone()), ZeroAmount, "reprice to 0");
    t.owner_ix(ix::CancelInvoice {}.data(), m.clone()).unwrap();
    assert_code(t.owner_ix(ix::CancelInvoice {}.data(), m), InvoiceNotOpen, "cancel of a cancelled invoice");

    assert_code(t.deposit(&client, from, 0, true, &[]), ZeroAmount, "a stranger's deposit of 0");
    let own = t.wallet(&owner.pubkey(), 10 * USDC);
    assert_code(t.deposit(&owner, own, 0, false, &[]), ZeroAmount, "the owner's unsplit deposit of 0");
}

/// Spec: error.rs `NotEnough`, "The pocket does not hold that much". move_between, fund_goal and
/// release_goal (the goal's own savings, even when the Goals pocket as a whole holds enough) name it.
/// Mutants killed: `NotEnough` swapped for another error in move_between, fund_goal, and in
/// release_goal's `g.saved` subtraction (withdraw's is tested).
#[test]
fn moving_more_than_a_pocket_holds_is_not_enough() {
    use pockets::error::PocketsError::NotEnough;
    let mut t = funded();
    t.create_goal(50 * USDC, 0).unwrap();
    t.create_goal(50 * USDC, 0).unwrap();
    let (g0, g1) = (t.goal_key(0), t.goal_key(1));
    let gm = |t: &T, g: Pubkey| acc::OwnerGoal { owner: t.owner.pubkey(), profile: t.profile, goal: g, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);

    assert_code(t.owner_ix(ix::MoveBetween { from: 0, to: 4, amount: 1 }.data(), t.owner_only()), NotEnough, "move from an empty Bills");
    assert_code(t.owner_ix(ix::MoveBetween { from: 4, to: 0, amount: 100 * USDC + 1 }.data(), t.owner_only()), NotEnough, "move more than Spend");
    let m = gm(&t, g0);
    assert_code(t.owner_ix(ix::FundGoal { from: 4, amount: 100 * USDC + 1 }.data(), m.clone()), NotEnough, "fund more than Spend");
    t.owner_ix(ix::FundGoal { from: 4, amount: 10 * USDC }.data(), m.clone()).unwrap();
    t.owner_ix(ix::FundGoal { from: 4, amount: 10 * USDC }.data(), gm(&t, g1)).unwrap();
    // The Goals pocket holds 20, but goal 0 holds 10 of it.
    assert_code(t.owner_ix(ix::ReleaseGoal { amount: 15 * USDC }.data(), m), NotEnough, "release more than the goal holds");
    assert_eq!(t.profile().balances, [0, 0, 20 * USDC, 0, 80 * USDC]);
}

/// Spec: lib.rs header and the brief, "No instruction can ... overflow, or panic", and error.rs
/// `Overflow`. With the books and goals tampered into a state the program itself cannot reach
/// (set directly in the accounts), every sum that would wrap returns `Overflow` and no balance
/// changes. Built with the repo's own account types.
/// Mutants killed: `Overflow` swapped for another error at move_between's credit, fund_goal's
/// Goals credit and goal credit, release_goal's two books updates, close_goal's two updates,
/// reconcile's books sum, receive's per-pocket and Spend credits, and create_goal's next_goal_id.
#[test]
fn tampered_books_overflow_cleanly_and_never_panic() {
    use pockets::error::PocketsError::Overflow;
    fn put<A: anchor_lang::AccountSerialize>(t: &mut T, key: Pubkey, a: &A) {
        let mut acct = t.svm.get_account(&key).unwrap();
        let mut data = Vec::new();
        a.try_serialize(&mut data).unwrap();
        assert_eq!(data.len(), acct.data.len());
        acct.data = data;
        t.svm.set_account(key, acct).unwrap();
    }
    fn books(t: &mut T, b: [u64; 5]) {
        let mut p = t.profile();
        p.balances = b;
        let key = t.profile;
        put(t, key, &p);
    }
    fn goal_state(t: &mut T, g: Pubkey, saved: u64) {
        let mut goal: Goal = read(&t.svm, &g);
        goal.saved = saved;
        put(t, g, &goal);
    }
    let mut t = T::new(false);
    t.create_goal(u64::MAX, 0).unwrap();
    let g = t.goal_key(0);
    let gm = acc::OwnerGoal { owner: t.owner.pubkey(), profile: t.profile, goal: g, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let max = u64::MAX;

    // move_between: the receiving pocket would wrap.
    books(&mut t, [10, 0, 0, 0, max]);
    assert_code(t.owner_ix(ix::MoveBetween { from: 0, to: 4, amount: 10 }.data(), t.owner_only()), Overflow, "move into a full Spend");
    // fund_goal: the Goals pocket would wrap, then the goal itself would.
    books(&mut t, [0, 0, max, 0, 5]);
    assert_code(t.owner_ix(ix::FundGoal { from: 4, amount: 5 }.data(), gm.clone()), Overflow, "fund into a full Goals pocket");
    books(&mut t, [0, 0, 0, 0, 5]);
    goal_state(&mut t, g, max);
    assert_code(t.owner_ix(ix::FundGoal { from: 4, amount: 5 }.data(), gm.clone()), Overflow, "fund a full goal");
    // release_goal: the goal holds more than the Goals pocket does, then Spend would wrap.
    books(&mut t, [0, 0, 0, 0, 0]);
    goal_state(&mut t, g, 10);
    assert_code(t.owner_ix(ix::ReleaseGoal { amount: 5 }.data(), gm.clone()), Overflow, "release more than the Goals pocket holds");
    books(&mut t, [0, 0, 10, 0, max]);
    assert_code(t.owner_ix(ix::ReleaseGoal { amount: 5 }.data(), gm.clone()), Overflow, "release into a full Spend");
    // close_goal: the same two.
    let close = acc::CloseGoal { owner: t.owner.pubkey(), profile: t.profile, goal: g, rent_payer: t.sponsor.pubkey(), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    books(&mut t, [0, 0, 0, 0, 0]);
    assert_code(t.owner_ix(ix::CloseGoal {}.data(), close.clone()), Overflow, "close a goal holding more than the Goals pocket");
    books(&mut t, [0, 0, 10, 0, max]);
    assert_code(t.owner_ix(ix::CloseGoal {}.data(), close), Overflow, "close into a full Spend");
    // reconcile: the books themselves would wrap.
    let rec = acc::Reconcile { owner: t.owner.pubkey(), profile: t.profile, vault: t.vault, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    books(&mut t, [max, 1, 0, 0, 0]);
    assert_code(t.owner_ix(ix::Reconcile {}.data(), rec), Overflow, "reconcile of books that wrap");
    // Payments: a pocket (Tax) that would wrap, and Spend that would wrap.
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    books(&mut t, [0, max, 0, 0, 0]);
    goal_state(&mut t, g, 0);
    assert_code(t.deposit(&client, from, 100, true, &[g]), Overflow, "a split payment into a full Tax");
    let owner = t.owner.insecure_clone();
    let own = t.wallet(&owner.pubkey(), 1_000 * USDC);
    books(&mut t, [0, 0, 0, 0, max]);
    assert_code(t.deposit(&owner, own, 5, false, &[]), Overflow, "an unsplit payment into a full Spend");
    assert_eq!(t.token_balance(&t.vault), 0);
    // create_goal: no id left.
    let mut p = t.profile();
    p.next_goal_id = u32::MAX;
    p.balances = [0; 5];
    let key = t.profile;
    put(&mut t, key, &p);
    let goal = t.goal_key(u32::MAX);
    let metas = acc::CreateGoal { payer: t.sponsor.pubkey(), owner: t.owner.pubkey(), profile: t.profile, goal, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    assert_code(t.owner_ix(ix::CreateGoal { target: 1, unlock_at: 0 }.data(), metas), Overflow, "a goal past id u32::MAX");
}

const OLD_DEVNET_MINT: Pubkey = anchor_lang::prelude::pubkey!("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");

fn make_mint(t: &mut T, key: Pubkey) {
    let mut data = vec![0u8; spl_token::state::Mint::LEN];
    spl_token::state::Mint { mint_authority: Some(t.sponsor.pubkey()).into(), supply: 0, decimals: 6, is_initialized: true, freeze_authority: None.into() }
        .pack_into_slice(&mut data);
    set_token_account(&mut t.svm, key, data);
}

/// Rewrites the profile and its vault to hold `old`: a profile made before the devnet pin changed.
fn make_legacy(t: &mut T, old: Pubkey) {
    make_mint(t, old);
    let mut vault = t.svm.get_account(&t.vault).unwrap();
    let mut v = spl_token::state::Account::unpack(&vault.data).unwrap();
    v.mint = old;
    spl_token::state::Account::pack(v, &mut vault.data).unwrap();
    t.svm.set_account(t.vault, vault).unwrap();
    let mut prof = t.svm.get_account(&t.profile).unwrap();
    prof.data[8 + 32..8 + 64].copy_from_slice(old.as_ref());
    t.svm.set_account(t.profile, prof).unwrap();
    t.mint = old;
}

/// Spec: error.rs `WrongMint`, "This token is not the one Pawket profiles hold", and the
/// `address = USDC_MINT @ PocketsError::WrongMint` pin on the `mint` account of PayIn (deposit,
/// pay_invoice) and Withdraw. A token account and mint that are not the pinned mint, handed to a
/// healthy profile, must be refused with that named error. DEFECT: the profile's `has_one = mint`
/// is checked first, so the transaction fails with Anchor's ConstraintHasOne (2001) and the named
/// pin is never the one that fires.
fn foreign_mint_fixture() -> (T, Pubkey, Keypair, Pubkey) {
    let mut t = T::new(false);
    let fake = Keypair::new().pubkey();
    make_mint(&mut t, fake);
    let client = Keypair::new();
    let from = foreign_token(&mut t, fake, client.pubkey());
    t.open_invoice([1; 16], 5 * USDC).unwrap();
    (t, fake, client, from)
}

fn foreign_token(t: &mut T, fake: Pubkey, owner: Pubkey) -> Pubkey {
    let key = Keypair::new().pubkey();
    let mut data = vec![0u8; spl_token::state::Account::LEN];
    spl_token::state::Account { mint: fake, owner, amount: 50 * USDC, delegate: None.into(), state: spl_token::state::AccountState::Initialized, is_native: None.into(), delegated_amount: 0, close_authority: None.into() }
        .pack_into_slice(&mut data);
    set_token_account(&mut t.svm, key, data);
    key
}

#[test]
fn a_foreign_mint_is_wrong_mint_on_deposit() {
    let (mut t, fake, client, from) = foreign_mint_fixture();
    let mut pay = t.pay_in(&client.pubkey(), from);
    pay.mint = fake;
    let metas = acc::Deposit { pay, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.send(Instruction::new_with_bytes(pockets::ID, &ix::Deposit { amount: 5 * USDC, use_split: true }.data(), metas), &[&client]);
    assert_code(r, pockets::error::PocketsError::WrongMint, "deposit with a foreign mint");
}

#[test]
fn a_foreign_mint_is_wrong_mint_on_pay_invoice() {
    let (mut t, fake, client, from) = foreign_mint_fixture();
    let mut pay = t.pay_in(&client.pubkey(), from);
    pay.mint = fake;
    let metas = acc::PayInvoice { pay, invoice: t.invoice_key([1; 16]), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.send(Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount: 5 * USDC }.data(), metas), &[&client]);
    assert_code(r, pockets::error::PocketsError::WrongMint, "pay_invoice with a foreign mint");
}

#[test]
fn a_foreign_mint_is_wrong_mint_on_withdraw() {
    let (mut t, fake, _client, _from) = foreign_mint_fixture();
    let owner_pk = t.owner.pubkey();
    let to = foreign_token(&mut t, fake, owner_pk);
    let metas = acc::Withdraw { owner: owner_pk, profile: t.profile, vault: t.vault, mint: fake, to, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.owner_ix(ix::Withdraw { pocket: 4, amount: 1 }.data(), metas);
    assert_code(r, pockets::error::PocketsError::WrongMint, "withdraw with a foreign mint");
}

/// Spec: same `WrongMint`. A profile left holding another mint (made before the pin changed) is
/// refused with the named error on the token paths and on reconcile; and a reconcile whose
/// vault holds another mint than the pinned one (profile still pinned) is too.
/// Mutants killed: `WrongMint` swapped for another error on PayIn.profile, Withdraw.profile,
/// Reconcile.profile and Reconcile.vault (the older tests only check that the call fails).
#[test]
fn a_legacy_profile_gets_wrong_mint_on_deposit_invoice_withdraw_and_reconcile() {
    use pockets::error::PocketsError::WrongMint;
    let mut t = T::new(false);
    t.open_invoice([1; 16], 5 * USDC).unwrap();
    // Reconcile: profile pinned, but the vault it names holds another mint.
    {
        let mut vault = t.svm.get_account(&t.vault).unwrap();
        let mut v = spl_token::state::Account::unpack(&vault.data).unwrap();
        v.mint = OLD_DEVNET_MINT;
        spl_token::state::Account::pack(v, &mut vault.data).unwrap();
        t.svm.set_account(t.vault, vault).unwrap();
        let metas = acc::Reconcile { owner: t.owner.pubkey(), profile: t.profile, vault: t.vault, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
        assert_code(t.owner_ix(ix::Reconcile {}.data(), metas), WrongMint, "reconcile with a vault of another mint");
    }
    make_legacy(&mut t, OLD_DEVNET_MINT);
    let owner = t.owner.insecure_clone();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 50 * USDC);
    assert_code(t.deposit(&client, from, USDC, true, &[]), WrongMint, "deposit into a legacy profile");
    assert_code(t.pay_invoice(&client, from, [1; 16], 5 * USDC, &[]), WrongMint, "pay_invoice into a legacy profile");
    let to = t.wallet(&owner.pubkey(), 0);
    let metas = acc::Withdraw { owner: owner.pubkey(), profile: t.profile, vault: t.vault, mint: t.mint, to, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    assert_code(t.owner_ix(ix::Withdraw { pocket: 4, amount: 1 }.data(), metas), WrongMint, "withdraw from a legacy profile");
    let metas = acc::Reconcile { owner: owner.pubkey(), profile: t.profile, vault: t.vault, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    assert_code(t.owner_ix(ix::Reconcile {}.data(), metas), WrongMint, "reconcile of a legacy profile");
}

/// Spec: error.rs `BadGoal`, "A goal account is not one of this profile's goals". An account in
/// remaining_accounts that is not a Goal at all (here the vault token account, writable) is BadGoal.
/// Mutant killed: the `Account::<Goal>::try_from` failure mapped to another error.
#[test]
fn an_account_that_is_not_a_goal_is_bad_goal() {
    let mut t = T::new(false);
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 50 * USDC);
    let vault = t.vault;
    assert_code(t.deposit(&client, from, USDC, true, &[vault]), pockets::error::PocketsError::BadGoal, "the vault named as a goal");
    let profile = t.profile;
    assert_code(t.deposit(&client, from, USDC, true, &[profile]), pockets::error::PocketsError::BadGoal, "the profile named as a goal");
}

/// Spec: README "What the events cover": every invoice change records an event with the values.
/// InvoiceOpened carries profile, id, amount and the invoice's own split; no test read its
/// `profile`. Mutant killed: `profile: Pubkey::default()` in InvoiceOpened.
/// And close_goal's GoalMoved names the goal that was closed, with a non-zero id.
/// Mutant killed: `goal: 0` in close_goal's GoalMoved.
#[test]
fn invoice_opened_and_close_goal_events_carry_profile_and_goal_id() {
    let mut t = funded();
    let owner = t.owner.insecure_clone();
    let id = [4u8; 16];
    let shares = Some([1000u16, 2000, 3000, 4000]);
    let i = Instruction::new_with_bytes(
        pockets::ID,
        &ix::OpenInvoice { id, amount: 12 * USDC, shares_bps: shares }.data(),
        acc::OpenInvoice { payer: t.sponsor.pubkey(), owner: owner.pubkey(), profile: t.profile, invoice: t.invoice_key(id), system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None),
    );
    let ev = t.events_of::<pockets::InvoiceOpened>(&[i], &[&owner]);
    assert_eq!(ev.len(), 1);
    assert_eq!((ev[0].profile, ev[0].id, ev[0].amount, ev[0].shares_bps), (t.profile, id, 12 * USDC, shares));

    t.create_goal(10 * USDC, 0).unwrap();
    t.create_goal(10 * USDC, 0).unwrap();
    let g1 = t.goal_key(1);
    let m = acc::OwnerGoal { owner: owner.pubkey(), profile: t.profile, goal: g1, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    t.owner_ix(ix::FundGoal { from: 4, amount: 3 * USDC }.data(), m).unwrap();
    let close = acc::CloseGoal { owner: owner.pubkey(), profile: t.profile, goal: g1, rent_payer: t.sponsor.pubkey(), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::CloseGoal {}.data(), close);
    let ev = t.events_of::<pockets::GoalMoved>(&[i], &[&owner]);
    assert_eq!(ev.len(), 1);
    assert_eq!((ev[0].profile, ev[0].goal, ev[0].pocket, ev[0].amount, ev[0].into_goal), (t.profile, 1, 4, 3 * USDC, false));
}

/// Spec: state.rs Profile has `bump` and `vault_bump` fields that every later seeds check
/// (`bump = profile.bump`) and the withdraw signer seeds read, so they must hold the real PDA
/// bumps of the profile and the vault. `vault_bump` is stored but nothing reads it back.
/// Mutant killed: `p.vault_bump = 0` in init_profile.
#[test]
fn a_profile_stores_the_real_bumps_of_itself_and_its_vault() {
    let t = T::new(false);
    let (profile, bump) = Pubkey::find_program_address(&[pockets::PROFILE_SEED, t.owner.pubkey().as_ref()], &pockets::ID);
    let (vault, vault_bump) = Pubkey::find_program_address(&[pockets::VAULT_SEED, profile.as_ref()], &pockets::ID);
    assert_eq!((profile, vault), (t.profile, t.vault));
    let p = t.profile();
    assert_eq!((p.bump, p.vault_bump), (bump, vault_bump));
}
