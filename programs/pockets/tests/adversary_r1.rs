//! Adversary round 1 against the pockets program (LiteSVM). Build first: `anchor build`.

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

/// A stranger sending lamports to the PDAs ahead of time must not stop the owner
/// opening a profile, an invoice or a goal.
#[test]
fn prefunded_pdas_do_not_block_init() {
    let mut t = T::new(true);
    let inv = t.invoice_key([7; 16]);
    let goal = t.goal_key(0);
    t.svm.airdrop(&inv, 1).unwrap();
    t.svm.airdrop(&goal, 1).unwrap();
    t.open_invoice([7; 16], 5 * USDC).expect("invoice blocked by a prefund");
    t.create_goal(5 * USDC, 0).expect("goal blocked by a prefund");
}

/// Spec: "Split of each payment: each funded pocket takes floor(amount * share_bps / 10000)".
/// A stranger paying in with use_split = false skips the owner's split entirely.
#[test]
fn a_stranger_cannot_skip_the_owners_split() {
    let mut t = T::new(false);
    let stranger = Keypair::new();
    let from = t.wallet(&stranger.pubkey(), 100 * USDC);
    t.deposit(&stranger, from, 100 * USDC, false, &[]).unwrap();
    assert_eq!(t.profile().balances[0], 40 * USDC, "Bills got nothing: books {:?}", t.profile().balances);
}

// ---------------------------------------------------------------- model fuzz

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
    fn amount(&mut self) -> u64 {
        match self.below(8) {
            0 => 1,
            1 => 0,
            2 => u64::MAX,
            3 => u64::MAX - self.below(3),
            4 => 10_001,
            5 => self.below(1_000) + 1,
            _ => self.below(500 * USDC) + 1,
        }
    }
}

fn model_split(amount: u64, shares: [u16; 4], room: [u64; 4]) -> ([u64; 4], u64) {
    let mut parts = [0u64; 4];
    for i in 0..4 {
        let s = ((amount as u128 * shares[i] as u128) / 10_000) as u64;
        parts[i] = s.min(room[i]);
    }
    let given: u64 = parts.iter().sum();
    (parts, amount - given)
}

fn check_invariants(t: &T, goals: &[(u32, Pubkey)], tag: &str) {
    let p = t.profile();
    let sum: u128 = p.balances.iter().map(|b| *b as u128).sum();
    assert_eq!(sum, t.token_balance(&t.vault) as u128, "{tag}: books {:?} vs vault", p.balances);
    let mut saved = 0u128;
    for (_, g) in goals {
        saved += read::<Goal>(&t.svm, g).saved as u128;
    }
    assert_eq!(saved, p.balances[2] as u128, "{tag}: goals saved vs Goals pocket");
}

fn no_panic(r: &R, tag: &str) {
    if let Err(e) = r {
        let logs = format!("{:?}", e.meta.logs);
        assert!(!logs.contains("panicked"), "{tag}: panic {logs}");
    }
}

fn run_fuzz(seed: u64, steps: usize) {
    let mut rng = Rng(seed | 1);
    let mut t = T::new(false);
    let owner_pk = t.owner.pubkey();
    let stranger = Keypair::new();
    let rich = t.wallet(&stranger.pubkey(), u64::MAX / 4);
    let owner_wallet = t.wallet(&owner_pk, 0);
    let mut goals: Vec<(u32, Pubkey)> = vec![];
    let mut closed: Vec<Pubkey> = vec![];
    let mut inv_n = 0u8;
    for step in 0..steps {
        let tag = format!("seed {seed} step {step}");
        let p = t.profile();
        match rng.below(14) {
            0 | 1 | 2 => {
                let mut sel: Vec<(u32, Pubkey)> = goals.iter().filter(|_| rng.below(3) != 0).cloned().collect();
                if rng.below(5) == 0 && sel.len() > 1 {
                    sel.reverse();
                }
                let mut keys: Vec<Pubkey> = sel.iter().map(|g| g.1).collect();
                let with_closed = rng.below(10) == 0 && !closed.is_empty();
                if with_closed {
                    keys.push(closed[0]);
                }
                let amount = rng.amount();
                let use_split = rng.below(4) != 0;
                // The stranger is never the owner, so the program always splits their payment.
                let split_applies = true;
                let all_goals = sel.len() == goals.len();
                let sorted = sel.windows(2).all(|w| w[0].0 < w[1].0);
                let before = t.profile();
                let gsaved: Vec<(u64, u64)> = sel.iter().map(|(_, k)| { let g: Goal = read(&t.svm, k); (g.saved, g.target) }).collect();
                let r = t.deposit(&stranger, rich, amount, use_split, &keys);
                no_panic(&r, &tag);
                match r {
                    Ok(()) => {
                        assert!(amount > 0, "{tag}: zero deposit accepted");
                        assert!(sorted && !with_closed, "{tag}: bad goal list accepted");
                        assert!(all_goals, "{tag}: a payment that skips goals was accepted");
                        let after = t.profile();
                        let mut want = before.balances;
                        let _ = use_split;
                        if split_applies {
                            let rooms: Vec<u64> = gsaved.iter().map(|(s, tg)| tg.saturating_sub(*s)).collect();
                            let groom = rooms.iter().fold(0u64, |a, r| a.saturating_add(*r));
                            let room = [
                                before.targets[0].saturating_sub(before.balances[0]),
                                u64::MAX,
                                groom,
                                before.targets[3].saturating_sub(before.balances[3]),
                            ];
                            let (parts, spend) = model_split(amount, before.shares_bps, room);
                            for i in 0..4 { want[i] += parts[i]; }
                            want[4] += spend;
                            let mut left = parts[2];
                            for ((s, tg), (_, k)) in gsaved.iter().zip(sel.iter()) {
                                let take = left.min(tg.saturating_sub(*s));
                                left -= take;
                                assert_eq!(read::<Goal>(&t.svm, k).saved, s + take, "{tag}: goal fill order");
                            }
                        } else {
                            want[4] += amount;
                        }
                        assert_eq!(after.balances, want, "{tag}: split differs from spec, amount {amount} shares {:?}", before.shares_bps);
                    }
                    Err(_) => {
                        assert_eq!(t.profile().balances, before.balances, "{tag}: failed tx changed state");
                    }
                }
            }
            3 => {
                let target = rng.amount();
                let unlock = match rng.below(4) {
                    0 => 0,
                    1 => t.now() + rng.below(1000) as i64,
                    2 => i64::MAX,
                    _ => -(rng.below(100) as i64),
                };
                if goals.len() < 6 && t.create_goal(target, unlock).is_ok() {
                    let id = p.next_goal_id;
                    goals.push((id, t.goal_key(id)));
                }
            }
            4 | 5 => {
                if !goals.is_empty() {
                    let (_, g) = goals[rng.below(goals.len() as u64) as usize];
                    let before: Goal = read(&t.svm, &g);
                    let metas = acc::OwnerGoal { owner: owner_pk, profile: t.profile, goal: g, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
                    let locked_before = before.unlock_at > t.now();
                    let r;
                    if rng.below(2) == 0 {
                        let target = rng.amount();
                        let unlock = match rng.below(5) {
                            0 => 0,
                            1 => before.unlock_at.wrapping_sub(1),
                            2 => before.unlock_at.wrapping_add(1),
                            3 => i64::MIN,
                            _ => t.now() + rng.below(1000) as i64,
                        };
                        r = t.owner_ix(ix::UpdateGoal { target, unlock_at: unlock }.data(), metas);
                        if locked_before && unlock < before.unlock_at {
                            assert!(r.is_err(), "{tag}: locked goal date moved earlier");
                        }
                    } else if rng.below(2) == 0 {
                        let amt = rng.amount();
                        r = t.owner_ix(ix::ReleaseGoal { amount: amt }.data(), metas);
                        if locked_before {
                            assert!(r.is_err(), "{tag}: released a locked goal");
                        }
                    } else {
                        let from = rng.below(6) as u8;
                        let amt = rng.amount();
                        r = t.owner_ix(ix::FundGoal { from, amount: amt }.data(), metas);
                    }
                    no_panic(&r, &tag);
                }
            }
            6 => {
                if !goals.is_empty() {
                    let i = rng.below(goals.len() as u64) as usize;
                    let (_, g) = goals[i];
                    let before: Goal = read(&t.svm, &g);
                    let locked = before.unlock_at > t.now();
                    let metas = acc::CloseGoal { owner: owner_pk, profile: t.profile, goal: g, rent_payer: t.sponsor.pubkey(), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
                    let r = t.owner_ix(ix::CloseGoal {}.data(), metas);
                    no_panic(&r, &tag);
                    if locked && before.saved > 0 {
                        assert!(r.is_err(), "{tag}: closed a locked funded goal");
                    }
                    if r.is_ok() {
                        goals.remove(i);
                        closed.push(g);
                    }
                }
            }
            7 | 8 => {
                let pocket = rng.below(6) as u8;
                let amt = if rng.below(2) == 0 { rng.amount() } else { p.balances[(pocket % 5) as usize] };
                let metas = acc::Withdraw { owner: owner_pk, profile: t.profile, vault: t.vault, mint: t.mint, to: owner_wallet, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
                let r = t.owner_ix(ix::Withdraw { pocket, amount: amt }.data(), metas);
                no_panic(&r, &tag);
                assert_eq!(t.profile().balances[2], p.balances[2], "{tag}: Goals pocket changed by withdraw");
            }
            9 => {
                let (from, to) = (rng.below(6) as u8, rng.below(6) as u8);
                let amt = rng.amount();
                let m = t.owner_only();
                let r = t.owner_ix(ix::MoveBetween { from, to, amount: amt }.data(), m);
                no_panic(&r, &tag);
                assert_eq!(t.profile().balances[2], p.balances[2], "{tag}: Goals pocket changed by move_between");
            }
            10 => {
                let bills = if rng.below(3) == 0 { u64::MAX } else { rng.amount() };
                let buffer = if rng.below(3) == 0 { u64::MAX } else { rng.amount() };
                let m = t.owner_only();
                t.owner_ix(ix::SetTargets { bills, buffer }.data(), m).unwrap();
            }
            11 => {
                let mut s = [0u16; 4];
                let mut left = 10_000u32;
                for x in s.iter_mut() {
                    let v = if rng.below(6) == 0 { 0 } else { rng.below(left as u64 + 1) as u32 };
                    *x = v as u16;
                    left -= v;
                }
                let m = t.owner_only();
                t.owner_ix(ix::SetSplit { shares_bps: s, order: ORDER }.data(), m).unwrap();
            }
            12 => {
                inv_n = inv_n.wrapping_add(1);
                let id = [inv_n; 16];
                let amt = rng.amount().max(1);
                if t.open_invoice(id, amt).is_ok() {
                    let r = t.pay_invoice(&stranger, rich, id, amt, &[]);
                    no_panic(&r, &tag);
                    if r.is_ok() {
                        assert!(t.pay_invoice(&stranger, rich, id, amt, &[]).is_err(), "{tag}: invoice paid twice");
                    }
                }
            }
            _ => {
                let now = t.now();
                match rng.below(3) {
                    0 => t.warp_to(now + rng.below(2000) as i64),
                    1 => t.warp_to(now - rng.below(50) as i64),
                    _ => {
                        let metas = acc::Reconcile { owner: owner_pk, profile: t.profile, vault: t.vault, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
                        let r = t.owner_ix(ix::Reconcile {}.data(), metas);
                        no_panic(&r, &tag);
                    }
                }
            }
        }
        check_invariants(&t, &goals, &tag);
    }
}

/// Nobody but the owner (not a stranger, not the sponsor who pays fees) can run an
/// owner instruction against the victim's profile.
#[test]
fn only_the_owner_signature_moves_anything() {
    let mut t = T::new(false);
    t.open_invoice([1; 16], 10 * USDC).unwrap();
    t.create_goal(10 * USDC, 0).unwrap();
    let payer = Keypair::new();
    let from = t.wallet(&payer.pubkey(), 100 * USDC);
    let g0 = t.goal_key(0);
    t.deposit(&payer, from, 100 * USDC, false, &[g0]).unwrap();
    let books = t.profile().balances;
    let attacker = Keypair::new();
    let att_wallet = t.wallet(&attacker.pubkey(), 0);
    let sponsor = t.sponsor.insecure_clone();
    let goal = t.goal_key(0);
    let invoice = t.invoice_key([1; 16]);
    let (profile, vault, mint) = (t.profile, t.vault, t.mint);
    let victim = t.owner.pubkey();
    for who in [&attacker, &sponsor] {
        let w = who.pubkey();
        let mut cases: Vec<(Vec<u8>, Vec<AccountMeta>)> = vec![];
        // the victim named as owner but not signing, and the signer named as owner
        for o in [victim, w] {
            cases.push((ix::Withdraw { pocket: 4, amount: 1 }.data(), acc::Withdraw { owner: o, profile, vault, mint, to: att_wallet, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)));
            cases.push((ix::MoveBetween { from: 4, to: 1, amount: 1 }.data(), acc::OwnerOnly { owner: o, profile, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)));
            cases.push((ix::SetSplit { shares_bps: [0; 4], order: ORDER }.data(), acc::OwnerOnly { owner: o, profile, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)));
            cases.push((ix::SetTargets { bills: 0, buffer: 0 }.data(), acc::OwnerOnly { owner: o, profile, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)));
            cases.push((ix::FundGoal { from: 4, amount: 1 }.data(), acc::OwnerGoal { owner: o, profile, goal, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)));
            cases.push((ix::ReleaseGoal { amount: 1 }.data(), acc::OwnerGoal { owner: o, profile, goal, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)));
            cases.push((ix::UpdateGoal { target: 1, unlock_at: 0 }.data(), acc::OwnerGoal { owner: o, profile, goal, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)));
            cases.push((ix::CloseGoal {}.data(), acc::CloseGoal { owner: o, profile, goal, rent_payer: sponsor.pubkey(), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)));
            cases.push((ix::CancelInvoice {}.data(), acc::OwnerInvoice { owner: o, profile, invoice, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)));
            cases.push((ix::SetInvoiceAmount { amount: 1 }.data(), acc::OwnerInvoice { owner: o, profile, invoice, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)));
            cases.push((ix::Reconcile {}.data(), acc::Reconcile { owner: o, profile, vault, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)));
        }
        for (data, mut metas) in cases {
            for m in metas.iter_mut() {
                m.is_signer = m.pubkey == w;
            }
            let present = metas.iter().any(|m| m.pubkey == w);
            let signers: Vec<&Keypair> = if present { vec![who] } else { vec![] };
            let r = t.send(Instruction::new_with_bytes(pockets::ID, &data, metas), &signers);
            assert!(r.is_err(), "a non-owner signature was accepted");
        }
    }
    assert_eq!(t.profile().balances, books);
    assert_eq!(t.token_balance(&att_wallet), 0);
}

#[test]
fn model_fuzz_seeds() {
    for seed in 1..=8u64 {
        run_fuzz(seed.wrapping_mul(0x9E3779B97F4A7C15), 150);
    }
}

/// The PDA a payment signs its event with (`emit_cpi!`).
fn event_authority() -> Pubkey {
    Pubkey::find_program_address(&[b"__event_authority"], &pockets::ID).0
}
