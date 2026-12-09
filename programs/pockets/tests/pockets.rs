//! The pockets program run in LiteSVM: payments split into pockets, invoices paid once,
//! goals filling and locking, and only the owner moving money. Build first as programs/pockets/README.md says (cargo-build-sbf).

use anchor_lang::{
    prelude::{Clock, Pubkey},
    solana_program::{instruction::Instruction, program_pack::Pack, system_program},
    AccountDeserialize, InstructionData, ToAccountMetas,
};
use anchor_spl::token::spl_token;
use litesvm::LiteSVM;
use pockets::{accounts as acc, instruction as ix, error::PocketsError, state::*};
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

const USDC: u64 = 1_000_000; // 6 decimals
const NONE: u64 = u64::MAX;
const SHARES: [u16; 4] = [4000, 1500, 1000, 500]; // Bills 40, Tax 15, Goals 10, Buffer 5, Spend 30
const ORDER: [u8; 4] = [0, 1, 2, 3];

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
    fn new() -> T {
        let mut svm = LiteSVM::new();
        let bytes = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/deploy/pockets.so"));
        svm.add_program(pockets::ID, bytes).unwrap();
        let sponsor = Keypair::new();
        svm.airdrop(&sponsor.pubkey(), 10_000_000_000).unwrap();
        // The owner has no SOL at all: the sponsor pays every fee and all rent.
        let owner = Keypair::new();
        let mint = pockets::USDC_MINT;
        let mut data = vec![0u8; spl_token::state::Mint::LEN];
        spl_token::state::Mint { mint_authority: Some(sponsor.pubkey()).into(), supply: 0, decimals: 6, is_initialized: true, freeze_authority: None.into() }
            .pack_into_slice(&mut data);
        set_token_account(&mut svm, mint, data);
        let profile = pda(&[pockets::PROFILE_SEED, owner.pubkey().as_ref()]);
        let vault = pda(&[pockets::VAULT_SEED, profile.as_ref()]);
        let mut t = T { svm, sponsor, owner, mint, profile, vault };
        let i = Instruction::new_with_bytes(
            pockets::ID,
            &ix::InitProfile { shares_bps: SHARES, order: ORDER }.data(),
            acc::InitProfile {
                payer: t.sponsor.pubkey(),
                owner: t.owner.pubkey(),
                profile,
                mint,
                vault,
                token_program: spl_token::ID,
                system_program: system_program::ID,
                event_authority: event_authority(),
                program: pockets::ID,
            }
            .to_account_metas(None),
        );
        let owner = t.owner.insecure_clone();
        t.send(i, &[&owner]).unwrap();
        t
    }

    /// Sends one instruction. The sponsor always pays the fee.
    fn send(&mut self, i: Instruction, signers: &[&Keypair]) -> Result<(), litesvm::types::FailedTransactionMetadata> {
        self.svm.expire_blockhash();
        let msg = Message::new_with_blockhash(&[i], Some(&self.sponsor.pubkey()), &self.svm.latest_blockhash());
        let mut all: Vec<&Keypair> = vec![&self.sponsor];
        all.extend(signers.iter().filter(|k| k.pubkey() != self.sponsor.pubkey()));
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &all).unwrap();
        self.svm.send_transaction(tx).map(|_| ())
    }

    /// A token account holding `amount` for `owner`.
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

    fn open_invoice(&mut self, id: [u8; 16], amount: u64) -> Pubkey {
        self.open_invoice_with(id, amount, None).unwrap();
        self.invoice_key(id)
    }

    /// Opens an invoice with its own split, or the profile's (None).
    fn open_invoice_with(&mut self, id: [u8; 16], amount: u64, shares_bps: Option<[u16; 4]>) -> Result<(), litesvm::types::FailedTransactionMetadata> {
        let invoice = self.invoice_key(id);
        let i = Instruction::new_with_bytes(
            pockets::ID,
            &ix::OpenInvoice { id, amount, shares_bps }.data(),
            acc::OpenInvoice { payer: self.sponsor.pubkey(), owner: self.owner.pubkey(), profile: self.profile, invoice, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }
                .to_account_metas(None),
        );
        let owner = self.owner.insecure_clone();
        self.send(i, &[&owner])
    }

    fn pay_invoice(&mut self, payer: &Keypair, from: Pubkey, id: [u8; 16], amount: u64, goals: &[Pubkey]) -> Result<(), litesvm::types::FailedTransactionMetadata> {
        let mut metas = acc::PayInvoice { pay: self.pay_in(&payer.pubkey(), from), invoice: self.invoice_key(id), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
        metas.extend(goals.iter().map(|g| anchor_lang::solana_program::instruction::AccountMeta::new(*g, false)));
        let i = Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount }.data(), metas);
        self.send(i, &[payer])
    }

    fn owner_ix(&mut self, data: Vec<u8>, metas: Vec<anchor_lang::solana_program::instruction::AccountMeta>) -> Result<(), litesvm::types::FailedTransactionMetadata> {
        let owner = self.owner.insecure_clone();
        self.send(Instruction::new_with_bytes(pockets::ID, &data, metas), &[&owner])
    }

    fn owner_only(&self) -> Vec<anchor_lang::solana_program::instruction::AccountMeta> {
        acc::OwnerOnly { owner: self.owner.pubkey(), profile: self.profile, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)
    }

    fn create_goal(&mut self, target: u64, unlock_at: i64) -> Pubkey {
        let id = self.profile().next_goal_id;
        let goal = pda(&[pockets::GOAL_SEED, self.profile.as_ref(), &id.to_le_bytes()]);
        let metas = acc::CreateGoal { payer: self.sponsor.pubkey(), owner: self.owner.pubkey(), profile: self.profile, goal, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }
            .to_account_metas(None);
        self.owner_ix(ix::CreateGoal { target, unlock_at }.data(), metas).unwrap();
        goal
    }

    fn goal_metas(&self, goal: Pubkey) -> Vec<anchor_lang::solana_program::instruction::AccountMeta> {
        acc::OwnerGoal { owner: self.owner.pubkey(), profile: self.profile, goal, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)
    }

    fn now(&self) -> i64 {
        self.svm.get_sysvar::<Clock>().unix_timestamp
    }

    fn warp_to(&mut self, t: i64) {
        let mut c = self.svm.get_sysvar::<Clock>();
        c.unix_timestamp = t;
        self.svm.set_sysvar(&c);
    }

    /// Every pocket added up is exactly what the vault holds.
    fn assert_books_balance(&self) {
        let p = self.profile();
        assert_eq!(p.balances.iter().sum::<u64>(), self.token_balance(&self.vault), "books {:?}", p.balances);
    }
}

fn set_token_account(svm: &mut LiteSVM, key: Pubkey, data: Vec<u8>) {
    let lamports = svm.minimum_balance_for_rent_exemption(data.len());
    svm.set_account(key, solana_account::Account { lamports, data, owner: spl_token::ID, executable: false, rent_epoch: 0 }.into()).unwrap();
}

fn read<A: AccountDeserialize>(svm: &LiteSVM, key: &Pubkey) -> A {
    A::try_deserialize(&mut &svm.get_account(key).unwrap().data[..]).unwrap()
}

fn code(e: PocketsError) -> u32 {
    anchor_lang::error::ERROR_CODE_OFFSET + e as u32
}

fn assert_err(r: Result<(), litesvm::types::FailedTransactionMetadata>, e: PocketsError) {
    let err = r.expect_err("expected the transaction to fail");
    let want = format!("Custom({})", code(e));
    assert!(format!("{:?}", err.err).contains(&want), "want {want}, got {:?}\nlogs: {:#?}", err.err, err.meta.logs);
}

const ID1: [u8; 16] = [1; 16];

#[test]
fn a_payment_fills_the_pockets_and_the_books_match_the_vault() {
    let mut t = T::new();
    let client = Keypair::new(); // no Pawket account, no SOL
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    t.open_invoice(ID1, 500 * USDC);
    t.pay_invoice(&client, from, ID1, 500 * USDC, &[]).unwrap();

    // No targets yet and no goals: Goals has nothing to fill, so its share goes to Spend.
    let p = t.profile();
    assert_eq!(p.balances, [200 * USDC, 75 * USDC, 0, 25 * USDC, 200 * USDC]);
    assert_eq!(t.token_balance(&from), 500 * USDC);
    t.assert_books_balance();
    let inv: Invoice = read(&t.svm, &t.invoice_key(ID1));
    assert_eq!(inv.status, INVOICE_PAID);
}

#[test]
fn covered_bills_and_reached_goals_send_their_share_to_spend() {
    let mut t = T::new();
    let goal = t.create_goal(30 * USDC, 0);
    let metas = t.owner_only();
    t.owner_ix(ix::SetTargets { bills: 100 * USDC, buffer: NONE }.data(), metas).unwrap();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    t.open_invoice(ID1, 500 * USDC);
    t.pay_invoice(&client, from, ID1, 500 * USDC, &[goal]).unwrap();

    // Bills wanted 200 but needed 100; the goal wanted 50 but needed 30. Tax never fills.
    assert_eq!(t.profile().balances, [100 * USDC, 75 * USDC, 30 * USDC, 25 * USDC, 270 * USDC]);
    let g: Goal = read(&t.svm, &goal);
    assert_eq!(g.saved, 30 * USDC);
    t.assert_books_balance();
}

#[test]
fn goals_trickle_in_order() {
    let mut t = T::new();
    let g1 = t.create_goal(20 * USDC, 0);
    let g2 = t.create_goal(1_000 * USDC, 0);
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    t.open_invoice(ID1, 500 * USDC);
    t.pay_invoice(&client, from, ID1, 500 * USDC, &[g1, g2]).unwrap();
    assert_eq!(read::<Goal>(&t.svm, &g1).saved, 20 * USDC);
    assert_eq!(read::<Goal>(&t.svm, &g2).saved, 30 * USDC);
    assert_eq!(t.profile().balances[2], 50 * USDC);
    t.assert_books_balance();
}

#[test]
fn goals_out_of_order_repeated_or_foreign_are_refused() {
    let mut t = T::new();
    let g1 = t.create_goal(20 * USDC, 0);
    let g2 = t.create_goal(20 * USDC, 0);
    let mut other = T::new();
    let foreign = other.create_goal(20 * USDC, 0);
    let foreign_acc = other.svm.get_account(&foreign).unwrap();
    t.svm.set_account(foreign, foreign_acc).unwrap();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    t.open_invoice(ID1, 10 * USDC);
    assert_err(t.pay_invoice(&client, from, ID1, 10 * USDC, &[g2, g1]), PocketsError::BadGoal);
    assert_err(t.pay_invoice(&client, from, ID1, 10 * USDC, &[g1, g1]), PocketsError::BadGoal);
    assert_err(t.pay_invoice(&client, from, ID1, 10 * USDC, &[foreign]), PocketsError::BadGoal);
    t.pay_invoice(&client, from, ID1, 10 * USDC, &[g1, g2]).unwrap();
}

#[test]
fn an_invoice_is_paid_once_for_exactly_its_amount() {
    let mut t = T::new();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    t.open_invoice(ID1, 500 * USDC);
    // Paying one unit first cannot block it.
    assert_err(t.pay_invoice(&client, from, ID1, 1, &[]), PocketsError::WrongAmount);
    assert_err(t.pay_invoice(&client, from, ID1, 501 * USDC, &[]), PocketsError::WrongAmount);
    t.pay_invoice(&client, from, ID1, 500 * USDC, &[]).unwrap();
    assert_err(t.pay_invoice(&client, from, ID1, 500 * USDC, &[]), PocketsError::InvoiceNotOpen);
    assert_eq!(t.token_balance(&from), 500 * USDC);
}

#[test]
fn a_cancelled_invoice_cannot_be_paid_or_reopened() {
    let mut t = T::new();
    let invoice = t.open_invoice(ID1, 5 * USDC);
    let metas = acc::OwnerInvoice { owner: t.owner.pubkey(), profile: t.profile, invoice, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    t.owner_ix(ix::CancelInvoice {}.data(), metas.clone()).unwrap();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 10 * USDC);
    assert_err(t.pay_invoice(&client, from, ID1, 5 * USDC, &[]), PocketsError::InvoiceNotOpen);
    assert_err(t.owner_ix(ix::SetInvoiceAmount { amount: 1 }.data(), metas), PocketsError::InvoiceNotOpen);
    // The same id cannot be opened again.
    let i = Instruction::new_with_bytes(
        pockets::ID,
        &ix::OpenInvoice { id: ID1, amount: 5 * USDC, shares_bps: None }.data(),
        acc::OpenInvoice { payer: t.sponsor.pubkey(), owner: t.owner.pubkey(), profile: t.profile, invoice, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None),
    );
    let owner = t.owner.insecure_clone();
    assert!(t.send(i, &[&owner]).is_err());
}

#[test]
fn only_the_owner_moves_money_or_changes_the_rules() {
    let mut t = T::new();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 100 * USDC);
    t.open_invoice(ID1, 100 * USDC);
    t.pay_invoice(&client, from, ID1, 100 * USDC, &[]).unwrap();

    let thief = Keypair::new();
    let thief_token = t.wallet(&thief.pubkey(), 0);
    // The thief signs as "owner" against the victim's profile.
    let w = acc::Withdraw { owner: thief.pubkey(), profile: t.profile, vault: t.vault, mint: t.mint, to: thief_token, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID };
    let i = Instruction::new_with_bytes(pockets::ID, &ix::Withdraw { pocket: 4, amount: 1 }.data(), w.to_account_metas(None));
    assert!(t.send(i, &[&thief]).is_err());
    let i = Instruction::new_with_bytes(
        pockets::ID,
        &ix::SetSplit { shares_bps: [0; 4], order: ORDER }.data(),
        acc::OwnerOnly { owner: thief.pubkey(), profile: t.profile, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None),
    );
    assert!(t.send(i, &[&thief]).is_err());
    // Not signing as the owner does not work either.
    let mut metas = acc::Withdraw { owner: t.owner.pubkey(), profile: t.profile, vault: t.vault, mint: t.mint, to: thief_token, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    metas[0].is_signer = false;
    let i = Instruction::new_with_bytes(pockets::ID, &ix::Withdraw { pocket: 4, amount: 1 }.data(), metas);
    assert!(t.send(i, &[]).is_err());
    assert_eq!(t.token_balance(&thief_token), 0);
    assert_eq!(t.token_balance(&t.vault), 100 * USDC);
}

#[test]
fn the_owner_withdraws_from_a_pocket_but_not_more_than_it_holds() {
    let mut t = T::new();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 100 * USDC);
    t.open_invoice(ID1, 100 * USDC);
    t.pay_invoice(&client, from, ID1, 100 * USDC, &[]).unwrap();
    let owner_pk = t.owner.pubkey();
    let to = t.wallet(&owner_pk, 0);
    let w = |pocket: u8, amount: u64, t: &T| {
        (
            ix::Withdraw { pocket, amount }.data(),
            acc::Withdraw { owner: t.owner.pubkey(), profile: t.profile, vault: t.vault, mint: t.mint, to, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None),
        )
    };
    let spend = t.profile().balances[4];
    let (d, m) = w(4, spend + 1, &t);
    assert_err(t.owner_ix(d, m), PocketsError::NotEnough);
    let (d, m) = w(2, 1, &t);
    assert_err(t.owner_ix(d, m), PocketsError::BadPocket);
    let (d, m) = w(4, spend, &t);
    t.owner_ix(d, m).unwrap();
    assert_eq!(t.token_balance(&to), spend);
    assert_eq!(t.profile().balances[4], 0);
    t.assert_books_balance();
}

#[test]
fn a_locked_goal_stays_until_its_date() {
    let mut t = T::new();
    let unlock = t.now() + 30 * 86_400;
    let goal = t.create_goal(100 * USDC, unlock);
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 100 * USDC);
    let mut metas = acc::Deposit { pay: t.pay_in(&client.pubkey(), from), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    metas.extend([anchor_lang::solana_program::instruction::AccountMeta::new(goal, false)]);
    t.send(Instruction::new_with_bytes(pockets::ID, &ix::Deposit { amount: 100 * USDC, use_split: true }.data(), metas), &[&client]).unwrap();
    let m = t.goal_metas(goal);
    t.owner_ix(ix::FundGoal { from: 4, amount: 5 * USDC }.data(), m.clone()).unwrap();
    assert_eq!(read::<Goal>(&t.svm, &goal).saved, 15 * USDC);

    assert_err(t.owner_ix(ix::ReleaseGoal { amount: 1 }.data(), m.clone()), PocketsError::GoalLocked);
    assert_err(t.owner_ix(ix::UpdateGoal { target: 100 * USDC, unlock_at: 0 }.data(), m.clone()), PocketsError::LockShortened);
    assert_err(t.owner_ix(ix::UpdateGoal { target: 100 * USDC, unlock_at: unlock - 1 }.data(), m.clone()), PocketsError::LockShortened);
    let close = acc::CloseGoal { owner: t.owner.pubkey(), profile: t.profile, goal, rent_payer: t.sponsor.pubkey(), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    assert_err(t.owner_ix(ix::CloseGoal {}.data(), close.clone()), PocketsError::GoalLocked);
    // Moving the date later is fine.
    t.owner_ix(ix::UpdateGoal { target: 100 * USDC, unlock_at: unlock + 10 }.data(), m.clone()).unwrap();

    t.warp_to(unlock + 10);
    t.owner_ix(ix::ReleaseGoal { amount: 5 * USDC }.data(), m).unwrap();
    t.owner_ix(ix::CloseGoal {}.data(), close).unwrap();
    let p = t.profile();
    assert_eq!(p.balances[2], 0);
    t.assert_books_balance();
}

#[test]
fn deposit_without_split_goes_to_spend_and_reconcile_books_strays() {
    let mut t = T::new();
    let owner_pk = t.owner.pubkey();
    let from = t.wallet(&owner_pk, 50 * USDC);
    let owner = t.owner.insecure_clone();
    let metas = acc::Deposit { pay: t.pay_in(&owner_pk, from), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    t.send(Instruction::new_with_bytes(pockets::ID, &ix::Deposit { amount: 50 * USDC, use_split: false }.data(), metas), &[&owner]).unwrap();
    assert_eq!(t.profile().balances, [0, 0, 0, 0, 50 * USDC]);

    // Someone sends 7 USDC straight to the vault, outside the program.
    let mut vault = t.svm.get_account(&t.vault).unwrap();
    let mut state = spl_token::state::Account::unpack(&vault.data).unwrap();
    state.amount += 7 * USDC;
    state.pack_into_slice(&mut vault.data);
    t.svm.set_account(t.vault, vault).unwrap();
    let metas = acc::Reconcile { owner: owner_pk, profile: t.profile, vault: t.vault, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    t.owner_ix(ix::Reconcile {}.data(), metas).unwrap();
    assert_eq!(t.profile().balances[4], 57 * USDC);
    t.assert_books_balance();
}

#[test]
fn a_bad_split_is_refused() {
    let mut t = T::new();
    let m = t.owner_only();
    assert_err(t.owner_ix(ix::SetSplit { shares_bps: [5000, 5000, 1, 0], order: ORDER }.data(), m.clone()), PocketsError::BadSplit);
    assert_err(t.owner_ix(ix::SetSplit { shares_bps: SHARES, order: [0, 0, 1, 2] }.data(), m), PocketsError::BadSplit);
}

#[test]
fn a_payment_must_name_every_goal() {
    let mut t = T::new();
    let g1 = t.create_goal(20 * USDC, 0);
    let _g2 = t.create_goal(20 * USDC, 0);
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 100 * USDC);
    t.open_invoice(ID1, 10 * USDC);
    assert_err(t.pay_invoice(&client, from, ID1, 10 * USDC, &[]), PocketsError::MissingGoals);
    assert_err(t.pay_invoice(&client, from, ID1, 10 * USDC, &[g1]), PocketsError::MissingGoals);
}

#[test]
fn goals_are_capped_so_a_payment_fits_one_transaction() {
    let mut t = T::new();
    for _ in 0..pockets::MAX_GOALS {
        t.create_goal(USDC, 0);
    }
    let id = t.profile().next_goal_id;
    let goal = pda(&[pockets::GOAL_SEED, t.profile.as_ref(), &id.to_le_bytes()]);
    let metas = acc::CreateGoal { payer: t.sponsor.pubkey(), owner: t.owner.pubkey(), profile: t.profile, goal, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    assert_err(t.owner_ix(ix::CreateGoal { target: USDC, unlock_at: 0 }.data(), metas), PocketsError::TooManyGoals);
}

#[test]
fn a_full_set_of_goals_fits_in_one_payment() {
    let mut t = T::new();
    let goals: Vec<Pubkey> = (0..pockets::MAX_GOALS).map(|_| t.create_goal(USDC, 0)).collect();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    t.open_invoice(ID1, 1_000 * USDC);
    t.pay_invoice(&client, from, ID1, 1_000 * USDC, &goals).unwrap();
    assert_eq!(t.profile().balances[2], pockets::MAX_GOALS as u64 * USDC);
    t.assert_books_balance();
}

#[test]
fn money_cannot_be_withdrawn_into_an_account_the_profile_owns() {
    let mut t = T::new();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 10 * USDC);
    t.open_invoice(ID1, 10 * USDC);
    t.pay_invoice(&client, from, ID1, 10 * USDC, &[]).unwrap();
    let profile = t.profile;
    let trap = t.wallet(&profile, 0);
    let metas = acc::Withdraw { owner: t.owner.pubkey(), profile, vault: t.vault, mint: t.mint, to: trap, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    // Refused: withdrawals go only to the owner's own token account.
    assert!(t.owner_ix(ix::Withdraw { pocket: 4, amount: USDC }.data(), metas).is_err());
    assert_eq!(t.token_balance(&trap), 0);
    // Someone else's account is refused the same way.
    let stranger = Keypair::new().pubkey();
    let theirs = t.wallet(&stranger, 0);
    let metas = acc::Withdraw { owner: t.owner.pubkey(), profile, vault: t.vault, mint: t.mint, to: theirs, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    assert!(t.owner_ix(ix::Withdraw { pocket: 4, amount: USDC }.data(), metas).is_err());
}

#[test]
fn a_profile_only_holds_usdc() {
    let mut t = T::new();
    let other_owner = Keypair::new();
    let fake_mint = Keypair::new().pubkey();
    let mut data = vec![0u8; spl_token::state::Mint::LEN];
    spl_token::state::Mint { mint_authority: Some(t.sponsor.pubkey()).into(), supply: 0, decimals: 6, is_initialized: true, freeze_authority: None.into() }.pack_into_slice(&mut data);
    set_token_account(&mut t.svm, fake_mint, data);
    let profile = pda(&[pockets::PROFILE_SEED, other_owner.pubkey().as_ref()]);
    let vault = pda(&[pockets::VAULT_SEED, profile.as_ref()]);
    let i = Instruction::new_with_bytes(
        pockets::ID,
        &ix::InitProfile { shares_bps: SHARES, order: ORDER }.data(),
        acc::InitProfile { payer: t.sponsor.pubkey(), owner: other_owner.pubkey(), profile, mint: fake_mint, vault, token_program: spl_token::ID, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None),
    );
    assert_err(t.send(i, &[&other_owner]), PocketsError::WrongMint);
}

/// The PDA a payment signs its event with (`emit_cpi!`).
fn event_authority() -> Pubkey {
    Pubkey::find_program_address(&[b"__event_authority"], &pockets::ID).0
}

/// The pocket order is for display only (Codex review r3): the same payment into the same
/// state splits identically whatever order the user chose, even when caps bind.
#[test]
fn changing_pocket_display_order_does_not_change_split() {
    let run = |order: [u8; 4]| {
        let mut t = T::new();
        t.owner_ix(ix::SetSplit { shares_bps: SHARES, order }.data(), t.owner_only()).unwrap();
        t.owner_ix(ix::SetTargets { bills: 30 * USDC, buffer: NONE }.data(), t.owner_only()).unwrap();
        let goal = t.create_goal(5 * USDC, 0);
        let client = Keypair::new();
        let from = t.wallet(&client.pubkey(), 100 * USDC);
        let mut metas = acc::Deposit { pay: t.pay_in(&client.pubkey(), from), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
        metas.push(anchor_lang::solana_program::instruction::AccountMeta::new(goal, false));
        t.send(Instruction::new_with_bytes(pockets::ID, &ix::Deposit { amount: 100 * USDC, use_split: true }.data(), metas), &[&client]).unwrap();
        (t.profile().balances, read::<Goal>(&t.svm, &goal).saved)
    };
    let first = run(ORDER);
    assert_eq!(first.0, [30 * USDC, 15 * USDC, 5 * USDC, 5 * USDC, 45 * USDC], "caps must bind for this test to mean anything");
    for order in [[3, 2, 1, 0], [2, 0, 3, 1], [1, 3, 0, 2]] {
        assert_eq!(run(order), first, "order {order:?} changed the split");
    }
}

/// An invoice can carry its own split (a Caracal user's request): its payment is shared out by
/// that split, the profile's default stays as it was, and other payments still use the default.
#[test]
fn an_invoice_with_its_own_split_uses_it_and_leaves_the_default() {
    let mut t = T::new();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    let own = [0, 3000, 0, 2000]; // Tax 30%, Buffer 20%, the rest to Spend
    t.open_invoice_with([7; 16], 100 * USDC, Some(own)).unwrap();
    assert_eq!(read::<Invoice>(&t.svm, &t.invoice_key([7; 16])).shares_bps, Some(own));
    t.pay_invoice(&client, from, [7; 16], 100 * USDC, &[]).unwrap();
    assert_eq!(t.profile().balances, [0, 30 * USDC, 0, 20 * USDC, 50 * USDC]);
    assert_eq!(t.profile().shares_bps, SHARES, "the default split must not change");

    // An invoice without its own split uses the default (no targets, no goals: Goals' share to Spend).
    t.open_invoice(ID1, 100 * USDC);
    t.pay_invoice(&client, from, ID1, 100 * USDC, &[]).unwrap();
    assert_eq!(t.profile().balances, [40 * USDC, 45 * USDC, 0, 25 * USDC, 90 * USDC]);
    t.assert_books_balance();
}

/// An invoice's own split follows the same rule as the profile's: at most 100% in all.
#[test]
fn an_invoice_split_over_100_percent_is_refused() {
    let mut t = T::new();
    assert_err(t.open_invoice_with([8; 16], 10 * USDC, Some([5000, 3000, 2000, 1])), PocketsError::BadSplit);
    t.open_invoice_with([8; 16], 10 * USDC, Some([5000, 3000, 2000, 0])).unwrap();
}

/// Caps still apply to an invoice's own split: a pocket never takes more than it still needs.
#[test]
fn an_invoice_split_still_respects_targets_and_goals() {
    let mut t = T::new();
    t.owner_ix(ix::SetTargets { bills: 10 * USDC, buffer: NONE }.data(), t.owner_only()).unwrap();
    let goal = t.create_goal(5 * USDC, 0);
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    t.open_invoice_with([9; 16], 100 * USDC, Some([5000, 0, 5000, 0])).unwrap();
    t.pay_invoice(&client, from, [9; 16], 100 * USDC, &[goal]).unwrap();
    assert_eq!(t.profile().balances, [10 * USDC, 0, 5 * USDC, 0, 85 * USDC]);
    assert_eq!(read::<Goal>(&t.svm, &goal).saved, 5 * USDC);
    t.assert_books_balance();
}
