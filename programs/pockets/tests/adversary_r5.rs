//! Adversary round 5 against the pockets program (LiteSVM). Build first: `anchor build`.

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

fn b64(s: &str) -> Vec<u8> {
    let val = |c: u8| match c {
        b'A'..=b'Z' => c - b'A',
        b'a'..=b'z' => c - b'a' + 26,
        b'0'..=b'9' => c - b'0' + 52,
        b'+' => 62,
        _ => 63,
    } as u32;
    let mut out = vec![];
    let (mut acc, mut bits) = (0u32, 0);
    for c in s.bytes().filter(|c| *c != b'=') {
        acc = (acc << 6) | val(c);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    out
}

impl T {
    fn send_meta(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> litesvm::types::TransactionResult {
        self.svm.expire_blockhash();
        let msg = Message::new_with_blockhash(ixs, Some(&self.sponsor.pubkey()), &self.svm.latest_blockhash());
        let mut all: Vec<&Keypair> = vec![&self.sponsor];
        all.extend(signers.iter().filter(|k| k.pubkey() != self.sponsor.pubkey()));
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &all).unwrap();
        self.svm.send_transaction(tx)
    }
}


/// Spec: "Events must report every movement of money exactly ... (an indexer builds the
/// user's activity history from them)." Events are written with `emit!` (program logs), and
/// the runtime keeps only the first 10_000 bytes of a transaction's logs. A payer who puts
/// cheap memo instructions in front of the payment fills the log budget, so the payment's
/// PaymentSplit event is never recorded although the money moved. The event must survive in
/// some durable form (logs or inner-instruction data, as `emit_cpi!` would give).
#[test]
fn a_payer_cannot_push_a_payments_event_out_of_the_logs() {
    let mut t = T::new(false);
    t.open_invoice([5; 16], 10 * USDC).unwrap();
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 100 * USDC);
    let memo: Pubkey = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr".parse().unwrap();
    let mut ixs = vec![];
    for _ in 0..60 {
        ixs.push(Instruction::new_with_bytes(memo, b"x", vec![]));
    }
    let metas = acc::PayInvoice { pay: t.pay_in(&client.pubkey(), from), invoice: t.invoice_key([5; 16]), event_authority: event_authority(), program: pockets::ID }.to_account_metas(None);
    ixs.push(Instruction::new_with_bytes(pockets::ID, &ix::PayInvoice { amount: 10 * USDC }.data(), metas));
    let meta = t.send_meta(&ixs, &[&client]).expect("tx failed");
    assert_eq!(read::<Invoice>(&t.svm, &t.invoice_key([5; 16])).status, INVOICE_PAID);
    assert_eq!(t.token_balance(&t.vault), 10 * USDC);
    let disc = <pockets::PaymentSplit as anchor_lang::Discriminator>::DISCRIMINATOR;
    let in_logs = meta.logs.iter().filter_map(|l| l.strip_prefix("Program data: ")).map(|s| b64(s)).any(|b| b.starts_with(disc));
    let in_inner = meta.inner_instructions.iter().flatten().any(|i| i.instruction.data.windows(disc.len()).any(|w| w == disc));
    assert!(
        in_logs || in_inner,
        "payment of {} units booked, invoice paid, but its PaymentSplit event is in neither the logs ({} lines, truncated: {}) nor inner instructions",
        10 * USDC,
        meta.logs.len(),
        meta.logs.iter().any(|l| l.contains("truncated"))
    );
}

/// The PDA a payment signs its event with (`emit_cpi!`).
fn event_authority() -> Pubkey {
    Pubkey::find_program_address(&[b"__event_authority"], &pockets::ID).0
}

/// Codex review r1: every owner instruction that moves money must keep its event when other
/// instructions fill the 10 KB log budget, so events go out as self-CPI instruction data.
#[test]
fn every_money_movement_event_survives_transaction_log_truncation() {
    use anchor_lang::Discriminator;
    let mut t = T::new(false);
    t.create_goal(10 * USDC, 0).unwrap();
    let g0 = t.goal_key(0);
    let client = Keypair::new();
    let from = t.wallet(&client.pubkey(), 200 * USDC);
    t.deposit(&client, from, 100 * USDC, true, &[g0]).unwrap();
    let mine = t.wallet(&t.owner.pubkey(), 0);
    let (owner, owner_pk, profile, vault, mint) = (t.owner.insecure_clone(), t.owner.pubkey(), t.profile, t.vault, t.mint);
    let (ea, prog) = (event_authority(), pockets::ID);
    let goal_metas = acc::OwnerGoal { owner: owner_pk, profile, goal: g0, event_authority: ea, program: prog }.to_account_metas(None);

    let stray = spl_token::instruction::transfer(&spl_token::ID, &from, &vault, &client.pubkey(), &[], USDC).unwrap();
    let cases: Vec<(&str, Vec<Instruction>, Vec<[u8; 8]>)> = vec![
        ("withdraw", vec![Instruction::new_with_bytes(pockets::ID, &ix::Withdraw { pocket: 4, amount: USDC }.data(),
            acc::Withdraw { owner: owner_pk, profile, vault, mint, to: mine, token_program: spl_token::ID, event_authority: ea, program: prog }.to_account_metas(None))],
            vec![disc::<pockets::Withdrawn>()]),
        ("move_between", vec![Instruction::new_with_bytes(pockets::ID, &ix::MoveBetween { from: 4, to: 1, amount: USDC }.data(), t.owner_only())],
            vec![disc::<pockets::Moved>()]),
        ("fund_goal", vec![Instruction::new_with_bytes(pockets::ID, &ix::FundGoal { from: 4, amount: USDC }.data(), goal_metas.clone())],
            vec![disc::<pockets::GoalMoved>()]),
        ("release_goal", vec![Instruction::new_with_bytes(pockets::ID, &ix::ReleaseGoal { amount: USDC }.data(), goal_metas.clone())],
            vec![disc::<pockets::GoalMoved>()]),
        ("reconcile", vec![stray, Instruction::new_with_bytes(pockets::ID, &ix::Reconcile {}.data(),
            acc::Reconcile { owner: owner_pk, profile, vault, event_authority: ea, program: prog }.to_account_metas(None))],
            vec![disc::<pockets::Reconciled>()]),
        ("close_goal (funded)", vec![Instruction::new_with_bytes(pockets::ID, &ix::CloseGoal {}.data(),
            acc::CloseGoal { owner: owner_pk, profile, goal: g0, rent_payer: t.sponsor.pubkey(), event_authority: ea, program: prog }.to_account_metas(None))],
            vec![disc::<pockets::GoalMoved>(), disc::<pockets::GoalClosed>()]),
    ];
    let memo: Pubkey = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr".parse().unwrap();
    for (name, ops, want) in cases {
        let mut ixs: Vec<Instruction> = (0..60).map(|_| Instruction::new_with_bytes(memo, b"x", vec![])).collect();
        ixs.extend(ops);
        let signers: Vec<&Keypair> = if name == "reconcile" { vec![&owner, &client] } else { vec![&owner] };
        let meta = t.send_meta(&ixs, &signers).unwrap_or_else(|e| panic!("{name} failed: {:?}", e.err));
        assert!(meta.logs.iter().any(|l| l.contains("truncated")), "{name}: the logs were not filled, so the test proves nothing");
        let events: Vec<&[u8]> = meta.inner_instructions.iter().flatten()
            .map(|i| &i.instruction.data[..])
            .filter(|d| d.starts_with(anchor_lang::event::EVENT_IX_TAG_LE))
            .map(|d| &d[8..16]).collect();
        for d in want {
            assert!(events.contains(&&d[..]), "{name} succeeded but its event is missing from the transaction record");
        }
    }
}

fn disc<E: anchor_lang::Discriminator>() -> [u8; 8] {
    E::DISCRIMINATOR.try_into().unwrap()
}
