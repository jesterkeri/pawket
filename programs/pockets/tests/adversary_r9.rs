//! Adversary round 9 against the pockets program (LiteSVM). Build first (see README):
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

/// A token account for `mint` owned by `owner`, holding `amount`: not the profile's vault.
fn decoy(t: &mut T, owner: &Pubkey, amount: u64) -> Pubkey {
    t.wallet(owner, amount)
}

/// Spec: "one vault token account whose authority is the Profile PDA" and "The pocket balances must
/// always add up to exactly what the vault holds". A payer who names some other token account (their
/// own) as the vault must be refused: otherwise the owner's books are credited with money that never
/// reached the vault. Run for `deposit` and for `pay_invoice`.
#[test]
fn a_payment_to_any_token_account_but_the_profiles_vault_is_refused() {
    let mut t = T::new(false);
    let payer = Keypair::new();
    let from = t.wallet(&payer.pubkey(), 100 * USDC);
    let fake_vault = decoy(&mut t, &payer.pubkey(), 0);
    t.open_invoice([9; 16], 10 * USDC).unwrap();
    let books = t.profile().balances;

    let mut pay = t.pay_in(&payer.pubkey(), from);
    pay.vault = fake_vault;
    let metas = acc::Deposit { pay, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.send(Instruction::new_with_bytes(pockets::ID, &ix::Deposit { amount: 10 * USDC, use_split: true }.data(), metas), &[&payer]);
    assert!(r.is_err(), "deposit accepted with a token account that is not the vault");

    let mut pay = t.pay_in(&payer.pubkey(), from);
    pay.vault = fake_vault;
    let invoice = t.invoice_key([9; 16]);
    let metas = acc::PayInvoice { pay, invoice, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.send(Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount: 10 * USDC }.data(), metas), &[&payer]);
    assert!(r.is_err(), "pay_invoice accepted with a token account that is not the vault");

    assert_eq!(t.profile().balances, books, "books were credited");
    assert_eq!(t.token_balance(&t.vault), 0);
    assert_eq!(t.token_balance(&from), 100 * USDC);
}

/// Spec: "after reconcile, which books stray tokens sent straight to the vault into Spend ... never
/// more". `reconcile` must read the profile's own vault: given any other token account that holds
/// more than the books, it would book money the vault does not have.
#[test]
fn reconcile_only_reads_the_profiles_own_vault() {
    let mut t = T::new(false);
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 100 * USDC);
    t.deposit(&client, from, 10 * USDC, true, &[]).unwrap();
    let rich = decoy(&mut t, &client.pubkey(), 1_000 * USDC);
    let books = t.profile().balances;
    let metas = acc::Reconcile { owner: t.owner.pubkey(), profile: t.profile, vault: rich, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.owner_ix(ix::Reconcile {}.data(), metas);
    assert!(r.is_err(), "reconcile accepted another token account as the vault");
    assert_eq!(t.profile().balances, books);
    assert_eq!(t.profile().balances.iter().sum::<u64>(), t.token_balance(&t.vault));
}

/// Spec: "Withdrawals go only to a token account the owner controls" and the books must match the
/// vault. Anyone can create another token account whose authority is the profile PDA. A withdraw
/// that names it as the vault would pay the owner out of that account and leave the real vault short
/// of what the books say, so it must be refused.
#[test]
fn withdraw_only_takes_from_the_profiles_own_vault() {
    let mut t = T::new(false);
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 100 * USDC);
    t.deposit(&client, from, 10 * USDC, true, &[]).unwrap();
    let profile = t.profile;
    let lookalike = decoy(&mut t, &profile, 50 * USDC);
    let owner_pk = t.owner.pubkey();
    let to = t.wallet(&owner_pk, 0);
    let books = t.profile().balances;
    let metas = acc::Withdraw { owner: owner_pk, profile: t.profile, vault: lookalike, mint: t.mint, to, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let r = t.owner_ix(ix::Withdraw { pocket: 4, amount: USDC }.data(), metas);
    assert!(r.is_err(), "withdraw drew from a token account that is not the vault");
    assert_eq!(t.profile().balances, books);
    assert_eq!(t.token_balance(&t.vault), 10 * USDC);
}

fn close_goal_metas(t: &T, goal: Pubkey, rent_payer: Pubkey) -> Vec<AccountMeta> {
    acc::CloseGoal { owner: t.owner.pubkey(), profile: t.profile, goal, rent_payer, event_authority: event_authority(), program: pockets::ID }
        .to_account_metas(None)
}

/// Spec: "The sponsor's SOL must not be extractable: rent it pays must come back to it or stay in the
/// account it paid for." The sponsor paid this goal's rent. The owner (who signs the close) names their
/// own account, then a stranger's, as the one to receive it: both must be refused and the rent must
/// stay put. Round 3 only closes with the sponsor named, so it never tries a different recipient.
#[test]
fn closing_a_goal_pays_its_rent_only_to_whoever_paid_it() {
    let mut t = T::new(false);
    t.create_goal(USDC, 0).unwrap();
    let goal = t.goal_key(0);
    let thief = t.owner.pubkey();
    let stranger = Keypair::new().pubkey();
    let goal_lamports = t.svm.get_balance(&goal).unwrap();
    for to in [thief, stranger] {
        let metas = close_goal_metas(&t, goal, to);
        let r = t.owner_ix(ix::CloseGoal {}.data(), metas);
        assert!(r.is_err(), "close_goal sent the sponsor's rent to {to}");
        assert_eq!(t.svm.get_balance(&to).unwrap_or(0), 0, "{to} received lamports");
        assert_eq!(t.svm.get_balance(&goal).unwrap(), goal_lamports, "the goal lost its rent");
    }
    // the sponsor still gets it back
    let before = t.svm.get_balance(&t.sponsor.pubkey()).unwrap();
    let metas = close_goal_metas(&t, goal, t.sponsor.pubkey());
    t.owner_ix(ix::CloseGoal {}.data(), metas).unwrap();
    assert!(t.svm.get_balance(&t.sponsor.pubkey()).unwrap() + 50_000 > before + goal_lamports, "the sponsor did not get the rent back");
}

/// Spec: "A goal with unlock_at in the future is locked: ... its date cannot be moved earlier or removed
/// until then." Keeping the same date is not moving it earlier: the owner must still be able to change
/// the target of a locked goal.
#[test]
fn a_locked_goals_target_can_change_with_the_same_date() {
    let mut t = T::new(false);
    let unlock = t.now() + 1_000;
    t.create_goal(10 * USDC, unlock).unwrap();
    let goal = t.goal_key(0);
    let metas = acc::OwnerGoal { owner: t.owner.pubkey(), profile: t.profile, goal, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    t.owner_ix(ix::UpdateGoal { target: 20 * USDC, unlock_at: unlock }.data(), metas).expect("same date, new target");
    let g: Goal = read(&t.svm, &goal);
    assert_eq!((g.target, g.unlock_at), (20 * USDC, unlock));
}

/// Spec: a locked goal "cannot be closed while holding money". One that holds nothing can be closed,
/// even before its date (otherwise its rent and its slot, one of at most 16, are stuck until then).
#[test]
fn an_empty_locked_goal_can_be_closed() {
    let mut t = T::new(false);
    let unlock = t.now() + 1_000_000;
    t.create_goal(10 * USDC, unlock).unwrap();
    let goal = t.goal_key(0);
    let metas = close_goal_metas(&t, goal, t.sponsor.pubkey());
    t.owner_ix(ix::CloseGoal {}.data(), metas).expect("an empty locked goal should close");
    assert_eq!(t.profile().goal_count, 0);
}

/// Spec: every money event is "exact". `move_between` from a pocket to itself moves nothing, so it must
/// not record a `Moved` event for it: it is refused.
#[test]
fn moving_a_pocket_into_itself_is_refused() {
    let mut t = T::new(false);
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 100 * USDC);
    t.deposit(&client, from, 10 * USDC, true, &[]).unwrap();
    let books = t.profile().balances;
    let metas = t.owner_only();
    let r = t.owner_ix(ix::MoveBetween { from: 4, to: 4, amount: 1 }.data(), metas);
    assert!(r.is_err(), "Spend to Spend was accepted");
    assert_eq!(t.profile().balances, books);
}
