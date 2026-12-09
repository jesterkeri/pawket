//! Adversary round 2 against the pockets program (LiteSVM). Build first: `anchor build`.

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
        let invoice = self.invoice_key(id);
        let i = Instruction::new_with_bytes(
            pockets::ID,
            &ix::OpenInvoice { id, amount, shares_bps: None }.data(),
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

fn budget_ixs() -> Vec<Instruction> {
    let id: Pubkey = "ComputeBudget111111111111111111111111111111".parse().unwrap();
    let mut limit = vec![2u8];
    limit.extend_from_slice(&200_000u32.to_le_bytes());
    let mut price = vec![3u8];
    price.extend_from_slice(&1_000u64.to_le_bytes());
    vec![Instruction::new_with_bytes(id, &limit, vec![]), Instruction::new_with_bytes(id, &price, vec![])]
}

/// Spec: "usable ... with a fee payer that is not the owner". A payment must name every
/// goal (up to 16), so the worst payment (invoice, 16 goals, sponsor as fee payer, a
/// wallet's usual compute-budget instructions) must still fit a 1232-byte transaction and
/// the compute limit.
#[test]
fn a_payment_with_sixteen_goals_fits_a_legacy_transaction() {
    let mut t = T::new(false);
    let goals: Vec<Pubkey> = (0..pockets::MAX_GOALS).map(|_| { t.create_goal(USDC, 0).unwrap(); t.goal_key(t.profile().next_goal_id - 1) }).collect();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    t.open_invoice([1; 16], 1_000 * USDC).unwrap();
    let mut metas = acc::PayInvoice { pay: t.pay_in(&client.pubkey(), from), invoice: t.invoice_key([1; 16]), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    metas.extend(goals.iter().map(|g| AccountMeta::new(*g, false)));
    let mut ixs = budget_ixs();
    ixs.push(Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount: 1_000 * USDC }.data(), metas));
    t.svm.expire_blockhash();
    let msg = Message::new_with_blockhash(&ixs, Some(&t.sponsor.pubkey()), &t.svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[&t.sponsor, &client]).unwrap();
    let size = 1 + 64 * tx.signatures.len() + tx.message.serialize().len();
    let r = t.svm.send_transaction(tx);
    let cu = match &r { Ok(m) => m.compute_units_consumed, Err(e) => e.meta.compute_units_consumed };
    eprintln!("size {size} cu {cu} ok {}", r.is_ok());
    assert!(r.is_ok(), "{:?}", r.as_ref().err().map(|e| e.err.clone()));
    assert!(size <= 1232, "transaction is {size} bytes, over the 1232 limit");
}

impl T {
    fn send_many(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> R {
        self.svm.expire_blockhash();
        let msg = Message::new_with_blockhash(ixs, Some(&self.sponsor.pubkey()), &self.svm.latest_blockhash());
        let mut all: Vec<&Keypair> = vec![&self.sponsor];
        all.extend(signers.iter().filter(|k| k.pubkey() != self.sponsor.pubkey()));
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &all).unwrap();
        self.svm.send_transaction(tx).map(|_| ())
    }
    fn og(&self, id: u32) -> Vec<AccountMeta> {
        acc::OwnerGoal { owner: self.owner.pubkey(), profile: self.profile, goal: self.goal_key(id), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)
    }
    fn close_ix(&self, id: u32) -> Instruction {
        let metas = acc::CloseGoal { owner: self.owner.pubkey(), profile: self.profile, goal: self.goal_key(id), rent_payer: self.sponsor.pubkey(), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
        Instruction::new_with_bytes(pockets::ID, &ix::CloseGoal {}.data(), metas)
    }
    fn books_match(&self) {
        let p = self.profile();
        let sum: u64 = p.balances.iter().sum();
        assert_eq!(sum, self.token_balance(&self.vault), "books {:?}", p.balances);
    }
}

/// Two payments of one invoice inside one transaction: only one may land.
#[test]
fn an_invoice_cannot_be_paid_twice_in_one_transaction() {
    let mut t = T::new(false);
    t.open_invoice([3; 16], 10 * USDC).unwrap();
    let c = Keypair::new();
    let from = t.wallet(&c.pubkey(), 100 * USDC);
    let metas = acc::PayInvoice { pay: t.pay_in(&c.pubkey(), from), invoice: t.invoice_key([3; 16]), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount: 10 * USDC }.data(), metas);
    assert!(t.send_many(&[i.clone(), i], &[&c]).is_err(), "paid twice");
    assert_eq!(t.token_balance(&t.vault), 0);
}

/// Closing a goal and naming it in a payment in the same transaction.
#[test]
fn a_closed_goal_cannot_be_named_in_the_same_transaction() {
    let mut t = T::new(false);
    t.create_goal(10 * USDC, 0).unwrap();
    let c = Keypair::new();
    let from = t.wallet(&c.pubkey(), 100 * USDC);
    let g0 = t.goal_key(0);
    let mut metas = acc::Deposit { pay: t.pay_in(&c.pubkey(), from), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    metas.push(AccountMeta::new(g0, false));
    let dep = Instruction::new_with_bytes(pockets::ID, &ix::Deposit { amount: 100 * USDC, use_split: true }.data(), metas);
    let owner = t.owner.insecure_clone();
    let r = t.send_many(&[t.close_ix(0), dep], &[&owner, &c]);
    assert!(r.is_err());
    t.books_match();
}

/// Lock boundaries: exactly at unlock_at the goal is free; one second before it is not.
#[test]
fn lock_boundary_is_exact() {
    let mut t = T::new(false);
    let now = t.now();
    t.create_goal(10 * USDC, now + 100).unwrap();
    let c = Keypair::new();
    let from = t.wallet(&c.pubkey(), 100 * USDC);
    let g0 = t.goal_key(0);
    t.deposit(&c, from, 100 * USDC, true, &[g0]).unwrap();
    let saved = read::<Goal>(&t.svm, &g0).saved;
    assert!(saved > 0);
    t.warp_to(now + 99);
    let m = t.og(0);
    assert!(t.owner_ix(ix::ReleaseGoal { amount: 1 }.data(), m.clone()).is_err());
    assert!(t.owner_ix(ix::UpdateGoal { target: 10 * USDC, unlock_at: now + 99 }.data(), m.clone()).is_err());
    assert!(t.owner_ix(ix::UpdateGoal { target: 10 * USDC, unlock_at: 0 }.data(), m.clone()).is_err());
    assert!(t.owner_ix(ix::UpdateGoal { target: 10 * USDC, unlock_at: i64::MIN }.data(), m.clone()).is_err());
    let owner = t.owner.insecure_clone();
    assert!(t.send_many(&[t.close_ix(0)], &[&owner]).is_err());
    t.warp_to(now + 100);
    t.owner_ix(ix::ReleaseGoal { amount: saved }.data(), m).unwrap();
    t.books_match();
}

/// A payment naming accounts that are not goals must be refused cleanly, never panic.
#[test]
fn hostile_remaining_accounts_are_refused() {
    let mut t = T::new(false);
    t.create_goal(10 * USDC, 0).unwrap();
    t.open_invoice([4; 16], 10 * USDC).unwrap();
    let c = Keypair::new();
    let from = t.wallet(&c.pubkey(), 100 * USDC);
    let g0 = t.goal_key(0);
    let inv = t.invoice_key([4; 16]);
    let lists: Vec<Vec<Pubkey>> = vec![vec![t.profile], vec![t.vault], vec![inv], vec![g0, g0], vec![g0; 40], vec![from], vec![t.mint], vec![spl_token::ID], vec![Pubkey::new_unique()]];
    for l in lists {
        let r = t.deposit(&c, from, 10 * USDC, true, &l);
        let e = r.expect_err("accepted");
        assert!(!format!("{:?}", e.meta.logs).contains("panicked"));
    }
    t.books_match();
}

/// The owner reprices or cancels a paid invoice, or reuses its id.
#[test]
fn a_paid_invoice_stays_paid() {
    let mut t = T::new(false);
    t.open_invoice([5; 16], 10 * USDC).unwrap();
    let c = Keypair::new();
    let from = t.wallet(&c.pubkey(), 100 * USDC);
    t.pay_invoice(&c, from, [5; 16], 10 * USDC, &[]).unwrap();
    let m = acc::OwnerInvoice { owner: t.owner.pubkey(), profile: t.profile, invoice: t.invoice_key([5; 16]), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    assert!(t.owner_ix(ix::CancelInvoice {}.data(), m.clone()).is_err());
    assert!(t.owner_ix(ix::SetInvoiceAmount { amount: 1 }.data(), m).is_err());
    assert!(t.open_invoice([5; 16], 10 * USDC).is_err(), "id reused");
    assert!(t.pay_invoice(&c, from, [5; 16], 10 * USDC, &[]).is_err());
}


/// The PDA a payment signs its event with (`emit_cpi!`).
fn event_authority() -> Pubkey {
    Pubkey::find_program_address(&[b"__event_authority"], &pockets::ID).0
}
