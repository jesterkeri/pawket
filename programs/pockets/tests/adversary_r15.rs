//! Adversary round 15 against the pockets program (LiteSVM). Build first (see README):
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

/// The split's display order is stored by init_profile and by set_split (state the app reads back).
#[test]
fn the_display_order_is_stored_by_init_and_set_split() {
    let mut t = T::new(false);
    assert_eq!(t.profile().order, ORDER);
    t.owner_ix(ix::SetSplit { shares_bps: [1000, 2000, 3000, 4000], order: [3, 1, 0, 2] }.data(), t.owner_only()).unwrap();
    let p = t.profile();
    assert_eq!((p.shares_bps, p.order), ([1000, 2000, 3000, 4000], [3, 1, 0, 2]));
}

/// SplitChanged reports exactly the shares and order that were stored.
#[test]
fn split_changed_reports_the_new_shares_and_order() {
    let mut t = T::new(false);
    let owner = t.owner.insecure_clone();
    let i = Instruction::new_with_bytes(pockets::ID, &ix::SetSplit { shares_bps: [1000, 2000, 3000, 4000], order: [3, 1, 0, 2] }.data(), t.owner_only());
    let ev = t.events_of::<pockets::SplitChanged>(&[i], &[&owner]);
    assert_eq!(ev.len(), 1);
    assert_eq!((ev[0].profile, ev[0].shares_bps, ev[0].order), (t.profile, [1000, 2000, 3000, 4000], [3, 1, 0, 2]));
}

/// InvoiceOpened reports the invoice's own split (Some, even all zeros) or None.
#[test]
fn invoice_opened_reports_the_invoices_own_split() {
    let mut t = T::new(false);
    let owner = t.owner.insecure_clone();
    for (id, own) in [([1u8; 16], Some([0u16, 0, 0, 0])), ([2; 16], Some([100, 200, 300, 400])), ([3; 16], None)] {
        let invoice = t.invoice_key(id);
        let i = Instruction::new_with_bytes(
            pockets::ID,
            &ix::OpenInvoice { id, amount: 5 * USDC, shares_bps: own }.data(),
            acc::OpenInvoice { payer: t.sponsor.pubkey(), owner: t.owner.pubkey(), profile: t.profile, invoice, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None),
        );
        let ev = t.events_of::<pockets::InvoiceOpened>(&[i], &[&owner]);
        assert_eq!(ev.len(), 1);
        assert_eq!((ev[0].id, ev[0].amount, ev[0].shares_bps), (id, 5 * USDC, own));
    }
}

/// A re-priced invoice is paid for its new amount only.
#[test]
fn a_repriced_invoice_is_paid_for_its_new_amount() {
    let mut t = T::new(false);
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 100 * USDC);
    t.open_invoice([1; 16], 10 * USDC).unwrap();
    let metas = acc::OwnerInvoice { owner: t.owner.pubkey(), profile: t.profile, invoice: t.invoice_key([1; 16]), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    t.owner_ix(ix::SetInvoiceAmount { amount: 20 * USDC }.data(), metas).unwrap();
    assert_eq!(read::<Invoice>(&t.svm, &t.invoice_key([1; 16])).amount, 20 * USDC);
    assert!(t.pay_invoice(&client, from, [1; 16], 10 * USDC, &[]).is_err());
    t.pay_invoice(&client, from, [1; 16], 20 * USDC, &[]).unwrap();
    assert_eq!(t.token_balance(&t.vault), 20 * USDC);
}

/// A goal holding more than its target (target lowered after saving, or over-funded by the owner) has
/// room 0, not an arithmetic panic: payments naming it still work and later goals still fill.
#[test]
fn an_over_target_goal_has_no_room_and_does_not_block_payments() {
    let mut t = T::new(false);
    t.create_goal(10 * USDC, 0).unwrap();
    t.create_goal(100 * USDC, 0).unwrap();
    let goals = [t.goal_key(0), t.goal_key(1)];
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    // Goals take 10%: 40 USDC, of which goal 0 takes 10 (its target) and goal 1 takes 30.
    t.deposit(&client, from, 400 * USDC, true, &goals).unwrap();
    assert_eq!(read::<Goal>(&t.svm, &goals[0]).saved, 10 * USDC);
    let m = acc::OwnerGoal { owner: t.owner.pubkey(), profile: t.profile, goal: goals[0], event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    t.owner_ix(ix::UpdateGoal { target: 4 * USDC, unlock_at: 0 }.data(), m.clone()).unwrap();
    t.owner_ix(ix::FundGoal { from: 4, amount: USDC }.data(), m).unwrap();
    // Goal 0 now holds 11 against a target of 4; goal 1 holds 30 of 100.
    let before = t.profile().balances;
    let i = t.deposit_ix(&client, from, 200 * USDC, &goals);
    let ev = t.events_of::<pockets::PaymentSplit>(&[i], &[&client]);
    assert_eq!(read::<Goal>(&t.svm, &goals[0]).saved, 11 * USDC);
    assert_eq!(read::<Goal>(&t.svm, &goals[1]).saved, 50 * USDC);
    assert_eq!(t.profile().balances[2] - before[2], 20 * USDC);
    assert_eq!(ev.len(), 1);
    let fills: Vec<(u32, u64)> = ev[0].goal_fills.iter().map(|f| (f.goal, f.amount)).collect();
    assert_eq!(fills, vec![(1, 20 * USDC)]);
}
