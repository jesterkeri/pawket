//! Adversary round 17 against the pockets program (LiteSVM). Build first (see README):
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

const OLD_DEVNET_MINT: Pubkey = anchor_lang::prelude::pubkey!("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");

/// Rewrites the profile and its vault to hold `old`: a profile made before the devnet pin changed.
fn make_legacy(t: &mut T, old: Pubkey) {
    let mut data = vec![0u8; spl_token::state::Mint::LEN];
    spl_token::state::Mint { mint_authority: Some(t.sponsor.pubkey()).into(), supply: 0, decimals: 6, is_initialized: true, freeze_authority: None.into() }
        .pack_into_slice(&mut data);
    set_token_account(&mut t.svm, old, data);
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

fn assert_wrong_mint(r: R, what: &str) {
    let err = r.expect_err(&format!("{what} was accepted for a profile holding a mint other than the pinned one"));
    let want = format!("Custom({})", anchor_lang::error::ERROR_CODE_OFFSET + pockets::error::PocketsError::WrongMint as u32);
    assert!(format!("{:?}", err.err).contains(&want), "{what}: want {want}, got {:?}\nlogs: {:#?}", err.err, err.meta.logs);
}

/// Spec: "Every instruction refuses ... a profile holding another mint." The older tests cover
/// deposit, withdraw, move_between, fund_goal and reconcile; these are the rest.
#[test]
fn open_invoice_refuses_a_profile_holding_another_mint() {
    let mut t = T::new(false);
    make_legacy(&mut t, OLD_DEVNET_MINT);
    let r = t.open_invoice([1; 16], 5 * USDC);
    assert_wrong_mint(r, "open_invoice");
}

#[test]
fn invoice_owner_instructions_refuse_a_profile_holding_another_mint() {
    let mut t = T::new(false);
    t.open_invoice([1; 16], 5 * USDC).unwrap();
    make_legacy(&mut t, OLD_DEVNET_MINT);
    let metas = acc::OwnerInvoice { owner: t.owner.pubkey(), profile: t.profile, invoice: t.invoice_key([1; 16]), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.owner_ix(ix::SetInvoiceAmount { amount: 6 * USDC }.data(), metas.clone());
    assert_wrong_mint(r, "set_invoice_amount");
    let r = t.owner_ix(ix::CancelInvoice {}.data(), metas);
    assert_wrong_mint(r, "cancel_invoice");
}

#[test]
fn create_goal_refuses_a_profile_holding_another_mint() {
    let mut t = T::new(false);
    make_legacy(&mut t, OLD_DEVNET_MINT);
    let r = t.create_goal(10 * USDC, 0);
    assert_wrong_mint(r, "create_goal");
}

#[test]
fn goal_instructions_refuse_a_profile_holding_another_mint() {
    let mut t = T::new(false);
    t.create_goal(10 * USDC, 0).unwrap();
    make_legacy(&mut t, OLD_DEVNET_MINT);
    let goal = t.goal_key(0);
    let metas = acc::OwnerGoal { owner: t.owner.pubkey(), profile: t.profile, goal, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.owner_ix(ix::UpdateGoal { target: 20 * USDC, unlock_at: 0 }.data(), metas.clone());
    assert_wrong_mint(r, "update_goal");
    let r = t.owner_ix(ix::ReleaseGoal { amount: 1 }.data(), metas);
    assert_wrong_mint(r, "release_goal");
    let metas = acc::CloseGoal { owner: t.owner.pubkey(), profile: t.profile, goal, rent_payer: t.sponsor.pubkey(), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.owner_ix(ix::CloseGoal {}.data(), metas);
    assert_wrong_mint(r, "close_goal");
}

#[test]
fn settings_instructions_refuse_a_profile_holding_another_mint() {
    let mut t = T::new(false);
    make_legacy(&mut t, OLD_DEVNET_MINT);
    let r = t.owner_ix(ix::SetSplit { shares_bps: [1, 2, 3, 4], order: [3, 2, 1, 0] }.data(), t.owner_only());
    assert_wrong_mint(r, "set_split");
    let r = t.owner_ix(ix::SetTargets { bills: 1, buffer: 2 }.data(), t.owner_only());
    assert_wrong_mint(r, "set_targets");
}

fn assert_code(r: R, e: pockets::error::PocketsError, what: &str) {
    let err = r.expect_err(&format!("{what} was accepted"));
    let want = format!("Custom({})", anchor_lang::error::ERROR_CODE_OFFSET + e as u32);
    assert!(format!("{:?}", err.err).contains(&want), "{what}: want {want}, got {:?}\nlogs: {:#?}", err.err, err.meta.logs);
}

/// Spec (lib.rs pay_invoice doc): every goal goes in remaining_accounts, writable. A goal named
/// read-only is refused as BadGoal whether or not it would have received anything.
#[test]
fn a_goal_named_read_only_is_refused_as_bad_goal() {
    for target in [0, 10 * USDC] {
        let mut t = T::new(false);
        t.create_goal(target, 0).unwrap();
        let payer = Keypair::new();
        let from = t.wallet(&payer.pubkey(), 100 * USDC);
        let goal = t.goal_key(0);
        let mut i = t.deposit_ix(&payer, from, 100 * USDC, &[goal]);
        i.accounts.last_mut().unwrap().is_writable = false;
        let r = t.send(i, &[&payer]);
        assert_code(r, pockets::error::PocketsError::BadGoal, &format!("a read-only goal with target {target}"));
        assert_eq!(t.token_balance(&t.vault), 0);
    }
}

/// Spec: events report "the values as they now stand, field by field". The earlier event tests
/// use goal id 0 or the default order, which a wrong constant would also match.
#[test]
fn profile_created_reports_a_non_default_order() {
    let mut t = T::new(false);
    let other = Keypair::new();
    let profile = pda(&[pockets::PROFILE_SEED, other.pubkey().as_ref()]);
    let vault = pda(&[pockets::VAULT_SEED, profile.as_ref()]);
    let (shares, order) = ([1000u16, 2000, 3000, 4000], [3u8, 1, 0, 2]);
    let i = Instruction::new_with_bytes(
        pockets::ID,
        &ix::InitProfile { shares_bps: shares, order }.data(),
        acc::InitProfile {
            payer: t.sponsor.pubkey(), owner: other.pubkey(), profile, mint: t.mint, vault,
            token_program: spl_token::ID, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID,
        }
        .to_account_metas(None),
    );
    let ev = t.events_of::<pockets::ProfileCreated>(&[i], &[&other]);
    assert_eq!(ev.len(), 1);
    assert_eq!((ev[0].shares_bps, ev[0].order), (shares, order));
    let p: Profile = read(&t.svm, &profile);
    assert_eq!((p.shares_bps, p.order), (shares, order));
}

#[test]
fn goal_updated_and_goal_closed_report_a_non_zero_goal_id() {
    let mut t = T::new(false);
    t.create_goal(10 * USDC, 0).unwrap();
    t.create_goal(10 * USDC, 0).unwrap();
    let owner = t.owner.insecure_clone();
    let metas = acc::OwnerGoal { owner: t.owner.pubkey(), profile: t.profile, goal: t.goal_key(1), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::UpdateGoal { target: 20 * USDC, unlock_at: 0 }.data(), metas);
    let ev = t.events_of::<pockets::GoalUpdated>(&[i], &[&owner]);
    assert_eq!(ev.len(), 1);
    assert_eq!(ev[0].goal, 1, "GoalUpdated named the wrong goal");
    let metas = acc::CloseGoal { owner: t.owner.pubkey(), profile: t.profile, goal: t.goal_key(1), rent_payer: t.sponsor.pubkey(), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::CloseGoal {}.data(), metas);
    let ev = t.events_of::<pockets::GoalClosed>(&[i], &[&owner]);
    assert_eq!(ev.len(), 1);
    assert_eq!((ev[0].profile, ev[0].goal), (t.profile, 1), "GoalClosed named the wrong goal");
}
