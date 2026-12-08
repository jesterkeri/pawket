//! Adversary round 10 against the pockets program (LiteSVM). Build first (see README):
//! `cargo-build-sbf --manifest-path programs/pockets/Cargo.toml --sbf-out-dir target/deploy`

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

/// Malformed instruction data (a bad Option tag, truncated args) must fail cleanly, never open an invoice.
#[test]
fn malformed_open_invoice_data_is_refused() {
    let mut t = T::new(false);
    let owner = t.owner.insecure_clone();
    let good = ix::OpenInvoice { id: [3; 16], amount: USDC, shares_bps: Some([1, 2, 3, 4]) }.data();
    let invoice = t.invoice_key([3; 16]);
    let metas = || acc::OpenInvoice { payer: t.sponsor.pubkey(), owner: t.owner.pubkey(), profile: t.profile, invoice, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let m = metas();
    let mut bad_tag = good.clone();
    bad_tag[8 + 16 + 8] = 2;
    assert!(raw(&mut t, bad_tag, m.clone(), &[&owner]).is_err());
    assert!(raw(&mut t, good[..good.len() - 1].to_vec(), m.clone(), &[&owner]).is_err());
    assert!(t.svm.get_account(&invoice).is_none_or(|a| a.data.is_empty()));
    raw(&mut t, good, m, &[&owner]).unwrap();
}

/// An invoice whose shares add to exactly 100%, paid with a huge amount, neither overflows nor loses units.
#[test]
fn a_full_invoice_split_with_a_huge_amount_keeps_the_books() {
    let mut t = T::new(false);
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), u64::MAX / 2);
    let amount = u64::MAX / 2 - 7;
    t.open_invoice_with([4; 16], amount, Some([2500, 2500, 2500, 2500])).unwrap();
    let mut metas = acc::PayInvoice { pay: t.pay_in(&client.pubkey(), from), invoice: t.invoice_key([4; 16]), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    metas.truncate(metas.len());
    t.send(Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount }.data(), metas), &[&client]).unwrap();
    let p = t.profile();
    assert_eq!(p.balances.iter().sum::<u64>(), amount);
    assert_eq!(t.token_balance(&t.vault), amount);
}

/// A stranger prefunds an invoice PDA that will carry its own split: opening still works and keeps the split.
#[test]
fn a_prefunded_invoice_pda_still_opens_with_its_split() {
    let mut t = T::new(false);
    let k = t.invoice_key([5; 16]);
    t.svm.airdrop(&k, 1).unwrap();
    t.open_invoice_with([5; 16], USDC, Some([0, 10_000, 0, 0])).unwrap();
    let inv: Invoice = read(&t.svm, &k);
    assert_eq!(inv.shares_bps, Some([0, 10_000, 0, 0]));
    assert_eq!(inv.status, INVOICE_OPEN);
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

fn shares(r: &mut Rng) -> [u16; 4] {
    let mut left = 10_000u64;
    let mut s = [0u16; 4];
    for x in s.iter_mut() {
        let v = if r.below(3) == 0 { 0 } else { r.below(left + 1) };
        *x = v as u16;
        left -= v;
    }
    s
}

/// Differential test of every payment against the spec's split rule, with invoice shares, targets and goals.
#[test]
fn random_payments_match_the_spec_model() {
    for seed in 1..=6u64 {
        let mut r = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let mut t = T::new(false);
        let ngoals = r.below(5);
        let gtarget: Vec<u64> = (0..ngoals).map(|_| r.below(50) * USDC / 7).collect();
        let goals: Vec<Pubkey> = gtarget.iter().map(|&g| { t.create_goal(g, 0).unwrap(); t.goal_key(t.profile().next_goal_id - 1) }).collect();
        let client = Keypair::new();
        let from = t.wallet(&client.pubkey(), 1_000_000_000 * USDC);
        let mut gsaved = vec![0u64; goals.len()];
        let mut bal = [0u64; 5];
        let mut next_id = 0u8;
        // Shares and targets in force, tracked from what the test sends, never read back.
        let (mut mshares, mut mbills, mut mbuffer) = (SHARES, u64::MAX, u64::MAX);
        for _ in 0..25 {
            if r.below(4) == 0 {
                let (b, f) = (if r.below(2) == 0 { u64::MAX } else { r.below(100) * USDC }, if r.below(2) == 0 { u64::MAX } else { r.below(100) * USDC });
                (mbills, mbuffer) = (b, f);
                t.owner_ix(ix::SetTargets { bills: b, buffer: f }.data(), acc::OwnerOnly { owner: t.owner.pubkey(), profile: t.profile, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)).unwrap();
            }
            if r.below(4) == 0 {
                let s = shares(&mut r);
                mshares = s;
                t.owner_ix(ix::SetSplit { shares_bps: s, order: ORDER }.data(), acc::OwnerOnly { owner: t.owner.pubkey(), profile: t.profile, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)).unwrap();
            }
            let amount = 1 + r.below(300_000_000);
            let inv_shares = if r.below(2) == 0 { Some(shares(&mut r)) } else { None };
            let use_inv = r.below(2) == 0;
            let s = if use_inv { inv_shares.unwrap_or(mshares) } else { mshares };
            let rooms = [mbills.saturating_sub(bal[0]), u64::MAX, gtarget.iter().zip(&gsaved).map(|(g, s)| g - s).sum::<u64>(), mbuffer.saturating_sub(bal[3])];
            let mut parts = [0u64; 4];
            for i in 0..4 { parts[i] = ((amount as u128 * s[i] as u128 / 10_000) as u64).min(rooms[i]); }
            let spend = amount - parts.iter().sum::<u64>();
            if use_inv {
                let id = [next_id; 16];
                next_id += 1;
                t.open_invoice_with(id, amount, inv_shares).unwrap();
                let mut metas = acc::PayInvoice { pay: t.pay_in(&client.pubkey(), from), invoice: t.invoice_key(id), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
                metas.extend(goals.iter().map(|g| AccountMeta::new(*g, false)));
                t.send(Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount }.data(), metas), &[&client]).unwrap();
            } else {
                t.deposit(&client, from, amount, true, &goals).unwrap();
            }
            for i in 0..4 { bal[i] += parts[i]; }
            bal[4] += spend;
            // The Goals share fills goals in id order, each up to its target (independent model, never read back).
            let mut left = parts[2];
            for i in 0..goals.len() {
                let add = left.min(gtarget[i] - gsaved[i]);
                gsaved[i] += add;
                left -= add;
            }
            assert_eq!(left, 0, "seed {seed}: Goals part exceeds the model's room");
            let got = t.profile().balances;
            assert_eq!(got, bal, "seed {seed}");
            assert_eq!(got.iter().sum::<u64>(), t.token_balance(&t.vault));
            assert_eq!(gsaved.iter().sum::<u64>(), got[2], "goals sum vs pocket");
            for (i, g) in goals.iter().enumerate() { let gg: Goal = read(&t.svm, g); assert_eq!(gg.saved, gsaved[i], "seed {seed}: goal {i}"); }
        }
    }
}

/// An invoice's own split fills several goals in id order, each up to its target, and the rest goes to Spend.
#[test]
fn invoice_override_fills_multiple_goals_in_id_order() {
    let mut t = T::new(false);
    for target in [10 * USDC, 20 * USDC, 30 * USDC] {
        t.create_goal(target, 0).unwrap();
    }
    let goals: Vec<Pubkey> = (0..3).map(|i| t.goal_key(i)).collect();
    let id = [7; 16];
    t.open_invoice_with(id, 50 * USDC, Some([0, 0, 9_000, 0])).unwrap();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 50 * USDC);
    let mut metas = acc::PayInvoice { pay: t.pay_in(&client.pubkey(), from), invoice: t.invoice_key(id), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    metas.extend(goals.iter().map(|g| AccountMeta::new(*g, false)));
    t.send(Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount: 50 * USDC }.data(), metas), &[&client]).unwrap();
    let saved: Vec<u64> = goals.iter().map(|g| read::<Goal>(&t.svm, g).saved).collect();
    assert_eq!(saved, vec![10 * USDC, 20 * USDC, 15 * USDC]);
    let p = t.profile();
    assert_eq!(p.balances[2], 45 * USDC);
    assert_eq!(p.balances[4], 5 * USDC);
    assert_eq!(p.balances.iter().sum::<u64>(), t.token_balance(&t.vault));
}
