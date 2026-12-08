//! Adversary round 7 against the pockets program (LiteSVM). Build first (see README):
//! `cargo-build-sbf --manifest-path programs/pockets/Cargo.toml --sbf-out-dir target/deploy`
//! and the stand-in smart wallet, which signs for its PDA and forwards one instruction:
//! `cargo-build-sbf --manifest-path programs/pockets/tests/fixtures/wallet/Cargo.toml --sbf-out-dir target/deploy`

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
type R = litesvm::types::TransactionResult;

/// Any address will do for the stand-in wallet program.
fn wallet_program() -> Pubkey {
    Pubkey::new_from_array([7u8; 32])
}

fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &pockets::ID).0
}

fn event_authority() -> Pubkey {
    Pubkey::find_program_address(&[b"__event_authority"], &pockets::ID).0
}

struct T {
    svm: LiteSVM,
    sponsor: Keypair,
    /// The owner is the wallet program's PDA, which signs only through a CPI.
    owner: Pubkey,
    bump: u8,
    mint: Pubkey,
    profile: Pubkey,
    vault: Pubkey,
}

impl T {
    fn new() -> T {
        let mut svm = LiteSVM::new();
        let bytes = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/deploy/pockets.so"));
        svm.add_program(pockets::ID, bytes).unwrap();
        let wbytes = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/deploy/wallet.so"));
        svm.add_program(wallet_program(), wbytes).unwrap();
        let sponsor = Keypair::new();
        svm.airdrop(&sponsor.pubkey(), 100_000_000_000).unwrap();
        let (owner, bump) = Pubkey::find_program_address(&[b"wallet"], &wallet_program());
        let mint = pockets::USDC_MINT;
        let mut data = vec![0u8; spl_token::state::Mint::LEN];
        spl_token::state::Mint { mint_authority: Some(sponsor.pubkey()).into(), supply: 0, decimals: 6, is_initialized: true, freeze_authority: None.into() }
            .pack_into_slice(&mut data);
        set_token_account(&mut svm, mint, data);
        let profile = pda(&[pockets::PROFILE_SEED, owner.as_ref()]);
        let vault = pda(&[pockets::VAULT_SEED, profile.as_ref()]);
        let mut t = T { svm, sponsor, owner, bump, mint, profile, vault };
        let i = Instruction::new_with_bytes(
            pockets::ID,
            &ix::InitProfile { shares_bps: SHARES, order: ORDER }.data(),
            acc::InitProfile { payer: t.sponsor.pubkey(), owner, profile, mint, vault, token_program: spl_token::ID, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None),
        );
        t.via_wallet(i, &[]).expect("init_profile through the wallet");
        t
    }

    /// Wraps `inner` in a call to the wallet program, which signs for its PDA.
    fn via_wallet(&mut self, inner: Instruction, signers: &[&Keypair]) -> R {
        let i = self.wrap(inner);
        self.send(i, signers)
    }

    /// The instruction the stand-in wallet runs to forward `inner`, signing as the owner PDA.
    fn wrap(&self, inner: Instruction) -> Instruction {
        let mut accounts = vec![AccountMeta::new_readonly(inner.program_id, false)];
        for m in inner.accounts {
            accounts.push(if m.pubkey == self.owner { AccountMeta { is_signer: false, ..m } } else { m });
        }
        let mut data = vec![self.bump];
        data.extend_from_slice(&inner.data);
        Instruction::new_with_bytes(wallet_program(), &data, accounts)
    }

    /// Sends and also returns the transaction's size on the wire.
    fn send_sized(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> (R, usize) {
        self.svm.expire_blockhash();
        let msg = Message::new_with_blockhash(ixs, Some(&self.sponsor.pubkey()), &self.svm.latest_blockhash());
        let mut all: Vec<&Keypair> = vec![&self.sponsor];
        all.extend(signers.iter().filter(|k| k.pubkey() != self.sponsor.pubkey()));
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &all).unwrap();
        let size = 1 + 64 * tx.signatures.len() + tx.message.serialize().len();
        (self.svm.send_transaction(tx), size)
    }

    fn send(&mut self, i: Instruction, signers: &[&Keypair]) -> R {
        self.send_all(&[i], signers)
    }

    fn send_all(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> R {
        self.svm.expire_blockhash();
        let msg = Message::new_with_blockhash(ixs, Some(&self.sponsor.pubkey()), &self.svm.latest_blockhash());
        let mut all: Vec<&Keypair> = vec![&self.sponsor];
        all.extend(signers.iter().filter(|k| k.pubkey() != self.sponsor.pubkey()));
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &all).unwrap();
        self.svm.send_transaction(tx)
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

    fn goal_key(&self, id: u32) -> Pubkey {
        pda(&[pockets::GOAL_SEED, self.profile.as_ref(), &id.to_le_bytes()])
    }

    fn invoice_key(&self, id: [u8; 16]) -> Pubkey {
        pda(&[pockets::INVOICE_SEED, self.profile.as_ref(), id.as_ref()])
    }

    fn create_goal(&mut self, target: u64, unlock_at: i64) -> Pubkey {
        let goal = self.goal_key(self.profile().next_goal_id);
        let metas = acc::CreateGoal { payer: self.sponsor.pubkey(), owner: self.owner, profile: self.profile, goal, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
        let i = Instruction::new_with_bytes(pockets::ID, &ix::CreateGoal { target, unlock_at }.data(), metas);
        self.via_wallet(i, &[]).expect("create_goal");
        goal
    }

    fn owner_only(&self) -> Vec<AccountMeta> {
        acc::OwnerOnly { owner: self.owner, profile: self.profile, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None)
    }

    fn open_invoice(&mut self, id: [u8; 16], amount: u64) -> R {
        let invoice = self.invoice_key(id);
        let i = Instruction::new_with_bytes(
            pockets::ID,
            &ix::OpenInvoice { id, amount, shares_bps: None }.data(),
            acc::OpenInvoice { payer: self.sponsor.pubkey(), owner: self.owner, profile: self.profile, invoice, system_program: system_program::ID, event_authority: event_authority(), program: pockets::ID }
                .to_account_metas(None),
        );
        self.via_wallet(i, &[])
    }

    fn deposit_ix(&self, payer: &Pubkey, from: Pubkey, amount: u64, use_split: bool, goals: &[Pubkey]) -> Instruction {
        let mut metas = acc::Deposit { pay: self.pay_in(payer, from), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
        metas.extend(goals.iter().map(|g| AccountMeta::new(*g, false)));
        Instruction::new_with_bytes(pockets::ID, &ix::Deposit { amount, use_split }.data(), metas)
    }

    fn pay_invoice_ix(&self, payer: &Pubkey, from: Pubkey, id: [u8; 16], amount: u64, goals: &[Pubkey]) -> Instruction {
        let mut metas = acc::PayInvoice { pay: self.pay_in(payer, from), invoice: self.invoice_key(id), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
        metas.extend(goals.iter().map(|g| AccountMeta::new(*g, false)));
        Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount }.data(), metas)
    }

    fn now(&self) -> i64 {
        self.svm.get_sysvar::<Clock>().unix_timestamp
    }
}

fn set_token_account(svm: &mut LiteSVM, key: Pubkey, data: Vec<u8>) {
    let lamports = svm.minimum_balance_for_rent_exemption(data.len());
    svm.set_account(key, solana_account::Account { lamports, data, owner: spl_token::ID, executable: false, rent_epoch: 0 }.into()).unwrap();
}

fn read<A: AccountDeserialize>(svm: &LiteSVM, key: &Pubkey) -> A {
    A::try_deserialize(&mut &svm.get_account(key).unwrap().data[..]).unwrap()
}

/// Spec: "The program must work with a smart-wallet owner (a PDA of another program that signs
/// via CPI, so the program itself runs one CPI level deep) and a fee payer that is not the owner."
/// Every owner instruction, run one CPI deep through a stand-in wallet (not LazorKit itself), must
/// succeed and keep the books equal to the vault after each step.
#[test]
fn a_smart_wallet_owner_can_run_every_owner_instruction() {
    let mut t = T::new();
    let owner = t.owner;
    let sponsor = t.sponsor.pubkey();
    let g0 = t.create_goal(5 * USDC, 0);
    let g1 = t.create_goal(5 * USDC, t.now() + 1_000);
    let own_wallet = t.wallet(&owner, 1_000 * USDC);

    // the owner pays into their own profile from the wallet's token account, with and without the split
    let i = t.deposit_ix(&owner, own_wallet, 100 * USDC, true, &[g0, g1]);
    t.via_wallet(i, &[]).expect("owner deposit, split, one CPI deep");
    assert_books(&t, "deposit split");
    let i = t.deposit_ix(&owner, own_wallet, 10 * USDC, false, &[]);
    t.via_wallet(i, &[]).expect("owner deposit, no split, one CPI deep");
    assert_books(&t, "deposit no split");

    t.open_invoice([1; 16], 50 * USDC).expect("open_invoice via wallet");
    let i = t.pay_invoice_ix(&owner, own_wallet, [1; 16], 50 * USDC, &[g0, g1]);
    t.via_wallet(i, &[]).expect("owner pays own invoice, one CPI deep");
    assert_books(&t, "pay_invoice");

    // configuration and invoice changes
    let i = Instruction::new_with_bytes(pockets::ID, &ix::SetTargets { bills: 500 * USDC, buffer: 50 * USDC }.data(), t.owner_only());
    t.via_wallet(i, &[]).expect("set_targets");
    let metas = acc::OwnerGoal { owner, profile: t.profile, goal: g1, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::UpdateGoal { target: 6 * USDC, unlock_at: t.now() + 2_000 }.data(), metas);
    t.via_wallet(i, &[]).expect("update_goal");
    t.open_invoice([3; 16], 20 * USDC).expect("second open_invoice via wallet");
    let metas = acc::OwnerInvoice { owner, profile: t.profile, invoice: t.invoice_key([3; 16]), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::SetInvoiceAmount { amount: 25 * USDC }.data(), metas.clone());
    t.via_wallet(i, &[]).expect("set_invoice_amount");
    let i = Instruction::new_with_bytes(pockets::ID, &ix::CancelInvoice {}.data(), metas);
    t.via_wallet(i, &[]).expect("cancel_invoice");
    assert_eq!(read::<Invoice>(&t.svm, &t.invoice_key([3; 16])).status, INVOICE_CANCELLED);
    let g1_state = read::<Goal>(&t.svm, &g1);
    assert_eq!((g1_state.target, g1_state.unlock_at), (6 * USDC, t.now() + 2_000));
    assert_eq!(t.profile().targets[0], 500 * USDC);
    assert_books(&t, "configuration");

    // moves, withdraw, fund, release, reconcile, close, set_split
    let i = Instruction::new_with_bytes(pockets::ID, &ix::MoveBetween { from: 4, to: 0, amount: USDC }.data(), t.owner_only());
    t.via_wallet(i, &[]).expect("move_between");
    assert_books(&t, "move_between");
    let i = Instruction::new_with_bytes(pockets::ID, &ix::SetSplit { shares_bps: [1000, 1000, 1000, 1000], order: ORDER }.data(), t.owner_only());
    t.via_wallet(i, &[]).expect("set_split");
    assert_books(&t, "set_split");
    let metas = acc::Withdraw { owner, profile: t.profile, vault: t.vault, mint: t.mint, to: own_wallet, token_program: spl_token::ID, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::Withdraw { pocket: 4, amount: USDC }.data(), metas);
    t.via_wallet(i, &[]).expect("withdraw");
    assert_books(&t, "withdraw");
    let metas = acc::OwnerGoal { owner, profile: t.profile, goal: g0, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::FundGoal { from: 4, amount: USDC }.data(), metas.clone());
    t.via_wallet(i, &[]).expect("fund_goal");
    assert_books(&t, "fund_goal");
    let i = Instruction::new_with_bytes(pockets::ID, &ix::ReleaseGoal { amount: USDC }.data(), metas);
    t.via_wallet(i, &[]).expect("release_goal");
    assert_books(&t, "release_goal");
    let metas = acc::Reconcile { owner, profile: t.profile, vault: t.vault, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::Reconcile {}.data(), metas);
    t.via_wallet(i, &[]).expect("reconcile");
    assert_books(&t, "reconcile");
    let metas = acc::CloseGoal { owner, profile: t.profile, goal: g0, rent_payer: sponsor, event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    let i = Instruction::new_with_bytes(pockets::ID, &ix::CloseGoal {}.data(), metas);
    t.via_wallet(i, &[]).expect("close_goal");
    assert_books(&t, "close_goal");
}

fn assert_books(t: &T, step: &str) {
    let held: u64 = t.profile().balances.iter().sum();
    assert_eq!(held, t.token_balance(&t.vault), "books and vault disagree after {step}");
}

/// A third party (its own signer, the sponsor paying fees) pays a smart-wallet owner's 16-goal invoice:
/// within the compute budget and a legacy transaction's 1232 bytes.
#[test]
fn a_third_party_pays_a_smart_wallet_owner_with_sixteen_goals() {
    let mut t = T::new();
    let goals: Vec<Pubkey> = (0..pockets::MAX_GOALS).map(|_| t.create_goal(USDC, 0)).collect();
    t.open_invoice([2; 16], 1_000 * USDC).unwrap();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 1_000 * USDC);
    let i = t.pay_invoice_ix(&client.pubkey(), from, [2; 16], 1_000 * USDC, &goals);
    let (r, size) = t.send_sized(&[i], &[&client]);
    let meta = r.unwrap_or_else(|e| panic!("16-goal third-party payment failed: {:?}\n{}", e.err, e.meta.logs.join("\n")));
    assert!(meta.compute_units_consumed < 200_000, "used {} compute units", meta.compute_units_consumed);
    assert!(size <= 1232, "transaction is {size} bytes, over the 1232 limit");
    assert_eq!(read::<Invoice>(&t.svm, &t.invoice_key([2; 16])).status, INVOICE_PAID);
    assert_books(&t, "third-party payment");
}

/// The owner (a smart wallet) pays its own 16-goal invoice through the wallet's CPI. The stand-in wallet
/// adds less than a real passkey wallet would, so the size margin here is a floor, not LazorKit's figure.
#[test]
fn sixteen_goals_through_a_wallet_cpi_fit_the_compute_budget() {
    let mut t = T::new();
    let owner = t.owner;
    let goals: Vec<Pubkey> = (0..pockets::MAX_GOALS).map(|_| t.create_goal(USDC, 0)).collect();
    let own_wallet = t.wallet(&owner, 1_000 * USDC);
    t.open_invoice([2; 16], 1_000 * USDC).unwrap();
    let i = t.pay_invoice_ix(&owner, own_wallet, [2; 16], 1_000 * USDC, &goals);
    let (r, size) = t.send_sized(&[t.wrap(i)], &[]);
    let meta = r.unwrap_or_else(|e| panic!("16-goal payment via the wallet failed: {:?}\n{}", e.err, e.meta.logs.join("\n")));
    assert!(meta.compute_units_consumed < 200_000, "used {} compute units", meta.compute_units_consumed);
    assert!(size <= 1232, "transaction is {size} bytes, over the 1232 limit");
    assert_books(&t, "wallet payment");
}
