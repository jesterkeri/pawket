//! Adversary round 8 against the pockets program (LiteSVM). Build first (see README):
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

/// The PDA a payment signs its event with (`emit_cpi!`).
fn event_authority() -> Pubkey {
    Pubkey::find_program_address(&[b"__event_authority"], &pockets::ID).0
}

/// Spec: "only the owner's signature can ... change the split, targets, invoices or goals".
/// `only_the_owner_signature_moves_anything` (round 1) claims "nobody but the owner can run an
/// owner instruction" but its case list leaves out `create_goal` and `open_invoice`, and
/// `init_profile` for someone else's address. Here a stranger and the sponsor try each against
/// the victim's profile, naming the victim as owner without their signature, or themselves as owner.
#[test]
fn nobody_but_the_owner_can_create_goals_open_invoices_or_init_the_owners_profile() {
    let mut t = T::new(false);
    let attacker = Keypair::new();
    let sponsor = t.sponsor.insecure_clone();
    let victim = t.owner.pubkey();
    let (profile, mint) = (t.profile, t.mint);
    let books = t.profile();
    for who in [&attacker, &sponsor] {
        let w = who.pubkey();
        for o in [victim, w] {
            let goal = t.goal_key(0);
            let invoice = t.invoice_key([9; 16]);
            let mut cases: Vec<(Vec<u8>, Vec<AccountMeta>)> = vec![
                (ix::CreateGoal { target: 1, unlock_at: 0 }.data(), acc::CreateGoal { payer: w, owner: o, profile, goal, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)),
                (ix::OpenInvoice { id: [9; 16], amount: 1, shares_bps: None }.data(), acc::OpenInvoice { payer: w, owner: o, profile, invoice, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)),
            ];
            // init_profile naming the victim as owner again (already exists) must also not pass
            cases.push((ix::InitProfile { shares_bps: [0; 4], order: ORDER }.data(), acc::InitProfile { payer: w, owner: o, profile, mint, vault: t.vault, token_program: spl_token::ID, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)));
            for (data, mut metas) in cases {
                for m in metas.iter_mut() {
                    m.is_signer = m.pubkey == w;
                }
                let r = t.send(Instruction::new_with_bytes(pockets::ID, &data, metas), &[who]);
                assert!(r.is_err(), "a non-owner signature ({w}) was accepted with owner {o}");
            }
        }
    }
    let after = t.profile();
    assert_eq!((after.next_goal_id, after.goal_count), (books.next_goal_id, books.goal_count));
    assert!(t.svm.get_account(&t.goal_key(0)).is_none(), "a goal was created for the victim");
    assert!(t.svm.get_account(&t.invoice_key([9; 16])).is_none(), "an invoice was opened for the victim");
}

/// The same, for an owner nobody has signed for yet: a profile PDA must not be creatable for an
/// address whose key did not sign (a stranger cannot squat someone's profile or choose its split).
#[test]
fn a_stranger_cannot_create_a_profile_for_an_address_that_did_not_sign() {
    let mut t = T::new(false);
    let victim = Keypair::new();
    let stranger = Keypair::new();
    let profile = pda(&[pockets::PROFILE_SEED, victim.pubkey().as_ref()]);
    let vault = pda(&[pockets::VAULT_SEED, profile.as_ref()]);
    let mut metas = acc::InitProfile { payer: stranger.pubkey(), owner: victim.pubkey(), profile, mint: t.mint, vault, token_program: spl_token::ID, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    for m in metas.iter_mut() {
        m.is_signer = m.pubkey == stranger.pubkey();
    }
    let r = t.send(Instruction::new_with_bytes(pockets::ID, &ix::InitProfile { shares_bps: [10_000, 0, 0, 0], order: ORDER }.data(), metas), &[&stranger]);
    assert!(r.is_err(), "a stranger created a profile for an address that did not sign");
    assert!(t.svm.get_account(&profile).is_none());
}

impl T {
    /// Sends and returns every genuine event (self-CPI data) the transaction recorded, decoded in order.
    fn events(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> Vec<Ev> {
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
            .map(|i| decode(&i.instruction.data[8..]))
            .collect()
    }
}

enum Ev {
    Payment(pockets::PaymentSplit),
    Withdrawn(pockets::Withdrawn),
    Moved(pockets::Moved),
    GoalMoved(pockets::GoalMoved),
    GoalClosed(pockets::GoalClosed),
    Reconciled(pockets::Reconciled),
    Other([u8; 8]),
}

impl std::fmt::Debug for Ev {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Ev::Other(d) => write!(f, "Other({d:?})"),
            _ => write!(f, "event"),
        }
    }
}

fn decode(d: &[u8]) -> Ev {
    use anchor_lang::{AnchorDeserialize, Discriminator};
    let (disc, mut body) = d.split_at(8);
    if disc == pockets::PaymentSplit::DISCRIMINATOR {
        Ev::Payment(AnchorDeserialize::deserialize(&mut body).unwrap())
    } else if disc == pockets::Withdrawn::DISCRIMINATOR {
        Ev::Withdrawn(AnchorDeserialize::deserialize(&mut body).unwrap())
    } else if disc == pockets::Moved::DISCRIMINATOR {
        Ev::Moved(AnchorDeserialize::deserialize(&mut body).unwrap())
    } else if disc == pockets::GoalMoved::DISCRIMINATOR {
        Ev::GoalMoved(AnchorDeserialize::deserialize(&mut body).unwrap())
    } else if disc == pockets::GoalClosed::DISCRIMINATOR {
        Ev::GoalClosed(AnchorDeserialize::deserialize(&mut body).unwrap())
    } else if disc == pockets::Reconciled::DISCRIMINATOR {
        Ev::Reconciled(AnchorDeserialize::deserialize(&mut body).unwrap())
    } else {
        Ev::Other(disc.try_into().unwrap())
    }
}

/// Spec: "every instruction that moves money ... records an event ... exact per pocket and per goal".
/// No earlier test decodes an event (they search the bytes for an amount or a discriminator), so a
/// swapped goal id or a wrong pocket field would pass. Decode each event and compare every field
/// with what the books and the goal accounts actually changed.
#[test]
fn every_money_event_matches_the_books_field_by_field() {
    let mut t = T::new(false);
    t.create_goal(30_001, 0).unwrap();
    t.create_goal(USDC, 0).unwrap();
    t.create_goal(500, 0).unwrap();
    let gk = [t.goal_key(0), t.goal_key(1), t.goal_key(2)];
    let owner = t.owner.insecure_clone();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    t.open_invoice([7; 16], 7_000_000).unwrap();
    let goals_saved = |t: &T| -> Vec<u64> { gk.iter().map(|g| read::<Goal>(&t.svm, g).saved).collect() };

    // an invoice payment naming three goals
    let (b0, s0) = (t.profile().balances, goals_saved(&t));
    let mut metas = acc::PayInvoice { pay: t.pay_in(&client.pubkey(), from), invoice: t.invoice_key([7; 16]), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    metas.extend(gk.iter().map(|g| AccountMeta::new(*g, false)));
    let evs = t.events(&[Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount: 7_000_000 }.data(), metas)], &[&client]);
    let (b1, s1) = (t.profile().balances, goals_saved(&t));
    assert_eq!(evs.len(), 1, "{evs:?}");
    let Ev::Payment(p) = &evs[0] else { panic!("{evs:?}") };
    assert_eq!((p.profile, p.invoice, p.payer, p.amount), (t.profile, Some([7; 16]), client.pubkey(), 7_000_000));
    let delta: Vec<u64> = (0..5).map(|i| b1[i] - b0[i]).collect();
    assert_eq!(vec![p.bills, p.tax, p.goals, p.buffer, p.spend], delta, "pocket amounts in the event differ from the books");
    let fills: Vec<(u32, u64)> = p.goal_fills.iter().map(|f| (f.goal, f.amount)).collect();
    let want: Vec<(u32, u64)> = (0..3).filter(|&i| s1[i] > s0[i]).map(|i| (i as u32, s1[i] - s0[i])).collect();
    assert_eq!(fills, want, "per-goal amounts in the event do not match the goals");
    assert_eq!(p.goals, fills.iter().map(|f| f.1).sum::<u64>());
    assert_eq!(p.bills + p.tax + p.goals + p.buffer + p.spend, p.amount);

    // owner moves
    let ev = t.events(&[Instruction::new_with_bytes(pockets::ID, &ix::MoveBetween { from: 4, to: 0, amount: 11 }.data(), t.owner_only())], &[&owner]);
    let [Ev::Moved(m)] = &ev[..] else { panic!("{ev:?}") };
    assert_eq!((m.profile, m.from, m.to, m.amount), (t.profile, 4, 0, 11));
    let og = |t: &T, i: usize| acc::OwnerGoal { owner: t.owner.pubkey(), profile: t.profile, goal: gk[i], event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let ev = t.events(&[Instruction::new_with_bytes(pockets::ID, &ix::FundGoal { from: 0, amount: 5 }.data(), og(&t, 2))], &[&owner]);
    let [Ev::GoalMoved(g)] = &ev[..] else { panic!("{ev:?}") };
    assert_eq!((g.profile, g.goal, g.pocket, g.amount, g.into_goal), (t.profile, 2, 0, 5, true));
    let ev = t.events(&[Instruction::new_with_bytes(pockets::ID, &ix::ReleaseGoal { amount: 3 }.data(), og(&t, 1))], &[&owner]);
    let [Ev::GoalMoved(g)] = &ev[..] else { panic!("{ev:?}") };
    assert_eq!((g.profile, g.goal, g.pocket, g.amount, g.into_goal), (t.profile, 1, 4, 3, false));
    let to = t.wallet(&owner.pubkey(), 0);
    let wm = acc::Withdraw { owner: owner.pubkey(), profile: t.profile, vault: t.vault, mint: t.mint, to, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let ev = t.events(&[Instruction::new_with_bytes(pockets::ID, &ix::Withdraw { pocket: 1, amount: 9 }.data(), wm)], &[&owner]);
    let [Ev::Withdrawn(w)] = &ev[..] else { panic!("{ev:?}") };
    assert_eq!((w.profile, w.pocket, w.to, w.amount), (t.profile, 1, to, 9));
    assert_eq!(t.token_balance(&to), 9);

    // stray tokens then reconcile
    let stray = spl_token::instruction::transfer(&spl_token::ID, &from, &t.vault, &client.pubkey(), &[], 123).unwrap();
    let rm = acc::Reconcile { owner: owner.pubkey(), profile: t.profile, vault: t.vault, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let ev = t.events(&[stray, Instruction::new_with_bytes(pockets::ID, &ix::Reconcile {}.data(), rm)], &[&owner, &client]);
    let [Ev::Reconciled(r)] = &ev[..] else { panic!("{ev:?}") };
    assert_eq!((r.profile, r.amount), (t.profile, 123));

    // closing a funded goal
    let saved = goals_saved(&t)[0];
    let cm = acc::CloseGoal { owner: owner.pubkey(), profile: t.profile, goal: gk[0], rent_payer: t.sponsor.pubkey(), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let ev = t.events(&[Instruction::new_with_bytes(pockets::ID, &ix::CloseGoal {}.data(), cm)], &[&owner]);
    let [Ev::GoalMoved(g), Ev::GoalClosed(c)] = &ev[..] else { panic!("{ev:?}") };
    assert_eq!((g.profile, g.goal, g.pocket, g.amount, g.into_goal), (t.profile, 0, 4, saved, false));
    assert_eq!((c.profile, c.goal), (t.profile, 0));
    let held: u64 = t.profile().balances.iter().sum();
    assert_eq!(held, t.token_balance(&t.vault));
}
