//! Adversary round 16 against the pockets program (LiteSVM). Build first (see README):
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

impl T {
    /// Number of events (self-CPI instructions carrying the event tag) the transaction recorded.
    fn event_count(&mut self, i: Instruction, signers: &[&Keypair]) -> usize {
        self.svm.expire_blockhash();
        let msg = Message::new_with_blockhash(&[i], Some(&self.sponsor.pubkey()), &self.svm.latest_blockhash());
        let mut all: Vec<&Keypair> = vec![&self.sponsor];
        all.extend(signers.iter().filter(|k| k.pubkey() != self.sponsor.pubkey()));
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &all).unwrap();
        let meta = self.svm.send_transaction(tx).unwrap_or_else(|e| panic!("tx failed: {:?}\n{}", e.err, e.meta.logs.join("\n")));
        meta.inner_instructions
            .iter()
            .flatten()
            .filter(|i| i.instruction.data.starts_with(anchor_lang::event::EVENT_IX_TAG_LE))
            .count()
    }
}

/// Spec: "Events report every money movement and every settings change exactly, field by field."
/// set_targets changes the Bills and Buffer targets, which decide how every later payment splits,
/// but it records no event: an indexer cannot see the change.
#[test]
fn set_targets_records_an_event() {
    let mut t = T::new(false);
    let owner = t.owner.insecure_clone();
    let i = Instruction::new_with_bytes(pockets::ID, &ix::SetTargets { bills: 500 * USDC, buffer: 50 * USDC }.data(), t.owner_only());
    let n = t.event_count(i, &[&owner]);
    assert_eq!(t.profile().targets[0], 500 * USDC);
    assert!(n >= 1, "set_targets changed the targets but recorded {n} events");
}

/// Same rule for a goal's target and unlock date (a lock date is a setting the user relies on).
#[test]
fn update_goal_records_an_event() {
    let mut t = T::new(false);
    t.create_goal(10 * USDC, 0).unwrap();
    let owner = t.owner.insecure_clone();
    let m = acc::OwnerGoal { owner: t.owner.pubkey(), profile: t.profile, goal: t.goal_key(0), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::UpdateGoal { target: 20 * USDC, unlock_at: 4_000_000_000 }.data(), m);
    let n = t.event_count(i, &[&owner]);
    assert_eq!(read::<Goal>(&t.svm, &t.goal_key(0)).target, 20 * USDC);
    assert!(n >= 1, "update_goal changed target and unlock date but recorded {n} events");
}

fn owner_goal_metas(t: &T, id: u32) -> Vec<AccountMeta> {
    acc::OwnerGoal { owner: t.owner.pubkey(), profile: t.profile, goal: t.goal_key(id), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)
}

/// Spec: release_goal "moves money from a goal back to Spend". Mutant: credit Bills instead.
#[test]
fn release_goal_credits_spend_and_nothing_else() {
    let mut t = T::new(false);
    t.create_goal(10 * USDC, 0).unwrap();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    t.deposit(&client, from, 100 * USDC, true, &[t.goal_key(0)]).unwrap();
    let before = t.profile().balances;
    assert_eq!(before[2], 10 * USDC);
    let m = owner_goal_metas(&t, 0);
    t.owner_ix(ix::ReleaseGoal { amount: 4 * USDC }.data(), m).unwrap();
    let after = t.profile().balances;
    assert_eq!(after[0], before[0], "Bills changed on release");
    assert_eq!(after[1], before[1], "Tax changed on release");
    assert_eq!(after[2], before[2] - 4 * USDC);
    assert_eq!(after[3], before[3], "Buffer changed on release");
    assert_eq!(after[4], before[4] + 4 * USDC, "Spend did not receive the release");
}

/// Spec: close_goal sends what the goal held to Spend.
#[test]
fn close_goal_credits_spend_and_nothing_else() {
    let mut t = T::new(false);
    t.create_goal(10 * USDC, 0).unwrap();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    t.deposit(&client, from, 100 * USDC, true, &[t.goal_key(0)]).unwrap();
    let before = t.profile().balances;
    let metas = acc::CloseGoal { owner: t.owner.pubkey(), profile: t.profile, goal: t.goal_key(0), rent_payer: t.sponsor.pubkey(), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    t.owner_ix(ix::CloseGoal {}.data(), metas).unwrap();
    let after = t.profile().balances;
    assert_eq!([after[0], after[1], after[3]], [before[0], before[1], before[3]]);
    assert_eq!(after[2], 0);
    assert_eq!(after[4], before[4] + 10 * USDC);
}

/// Spec: an invoice is paid "for exactly its current amount"; open_invoice refuses 0, so re-pricing
/// to 0 must too (otherwise an open invoice nobody can ever pay).
#[test]
fn an_invoice_cannot_be_repriced_to_zero() {
    let mut t = T::new(false);
    t.open_invoice([1; 16], 10 * USDC).unwrap();
    let metas = acc::OwnerInvoice { owner: t.owner.pubkey(), profile: t.profile, invoice: t.invoice_key([1; 16]), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    assert!(t.owner_ix(ix::SetInvoiceAmount { amount: 0 }.data(), metas).is_err());
    assert_eq!(read::<Invoice>(&t.svm, &t.invoice_key([1; 16])).amount, 10 * USDC);
}

/// Spec: events report money movements exactly. Closing an empty goal moves no money, so no GoalMoved.
#[test]
fn closing_an_empty_goal_reports_no_money_movement() {
    let mut t = T::new(false);
    t.create_goal(10 * USDC, 0).unwrap();
    let owner = t.owner.insecure_clone();
    let metas = acc::CloseGoal { owner: t.owner.pubkey(), profile: t.profile, goal: t.goal_key(0), rent_payer: t.sponsor.pubkey(), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::CloseGoal {}.data(), metas);
    let ev = t.events_of::<pockets::GoalMoved>(&[i], &[&owner]);
    assert!(ev.is_empty(), "a zero-amount GoalMoved was reported: {:?}", ev.iter().map(|e| e.amount).collect::<Vec<_>>());
}

/// Same for reconcile with nothing to book: no Reconciled event of 0.
#[test]
fn reconcile_with_nothing_to_book_reports_nothing() {
    let mut t = T::new(false);
    let owner = t.owner.insecure_clone();
    let metas = acc::Reconcile { owner: t.owner.pubkey(), profile: t.profile, vault: t.vault, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::Reconcile {}.data(), metas);
    let ev = t.events_of::<pockets::Reconciled>(&[i], &[&owner]);
    assert!(ev.is_empty(), "a zero-amount Reconciled was reported: {:?}", ev.iter().map(|e| e.amount).collect::<Vec<_>>());
}

// ---- Added with the fix (settings events, Joshua 8 Dec): each settings event carries the new values exactly. ----

#[test]
fn init_profile_records_profile_created_with_its_split() {
    let mut t = T::new(false);
    let other = Keypair::new();
    let profile = pda(&[pockets::PROFILE_SEED, other.pubkey().as_ref()]);
    let vault = pda(&[pockets::VAULT_SEED, profile.as_ref()]);
    let i = Instruction::new_with_bytes(
        pockets::ID,
        &ix::InitProfile { shares_bps: SHARES, order: ORDER }.data(),
        acc::InitProfile {
            payer: t.sponsor.pubkey(), owner: other.pubkey(), profile, mint: t.mint, vault,
            token_program: spl_token::ID, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID,
        }
        .to_account_metas(None),
    );
    let ev = t.events_of::<pockets::ProfileCreated>(&[i], &[&other]);
    assert_eq!(ev.len(), 1);
    assert_eq!((ev[0].profile, ev[0].owner, ev[0].mint), (profile, other.pubkey(), t.mint));
    assert_eq!((ev[0].shares_bps, ev[0].order), (SHARES, ORDER));
}

#[test]
fn set_targets_records_the_targets_as_set() {
    let mut t = T::new(false);
    let owner = t.owner.insecure_clone();
    let i = Instruction::new_with_bytes(pockets::ID, &ix::SetTargets { bills: 500 * USDC, buffer: u64::MAX }.data(), t.owner_only());
    let ev = t.events_of::<pockets::TargetsChanged>(&[i], &[&owner]);
    assert_eq!(ev.len(), 1);
    assert_eq!((ev[0].profile, ev[0].bills, ev[0].buffer), (t.profile, 500 * USDC, u64::MAX));
}

#[test]
fn create_goal_records_its_id_target_and_unlock_date() {
    let mut t = T::new(false);
    t.create_goal(USDC, 0).unwrap();
    let owner = t.owner.insecure_clone();
    let goal = t.goal_key(1);
    let m = acc::CreateGoal { payer: t.sponsor.pubkey(), owner: t.owner.pubkey(), profile: t.profile, goal, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }
        .to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::CreateGoal { target: 7 * USDC, unlock_at: 4_000_000_000 }.data(), m);
    let ev = t.events_of::<pockets::GoalCreated>(&[i], &[&owner]);
    assert_eq!(ev.len(), 1);
    assert_eq!((ev[0].profile, ev[0].goal, ev[0].target, ev[0].unlock_at), (t.profile, 1, 7 * USDC, 4_000_000_000));
}

#[test]
fn update_goal_records_the_new_target_and_unlock_date() {
    let mut t = T::new(false);
    t.create_goal(10 * USDC, 0).unwrap();
    let owner = t.owner.insecure_clone();
    let i = Instruction::new_with_bytes(pockets::ID, &ix::UpdateGoal { target: 20 * USDC, unlock_at: 4_000_000_000 }.data(), owner_goal_metas(&t, 0));
    let ev = t.events_of::<pockets::GoalUpdated>(&[i], &[&owner]);
    assert_eq!(ev.len(), 1);
    assert_eq!((ev[0].profile, ev[0].goal, ev[0].target, ev[0].unlock_at), (t.profile, 0, 20 * USDC, 4_000_000_000));
}
