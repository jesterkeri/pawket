//! A stand-in smart wallet: signs for its PDA (seed "wallet") and forwards one instruction.
//! accounts[0] = target program, accounts[1..] = the target's accounts verbatim.
//! data[0] = wallet PDA bump, data[1..] = target instruction data.
use anchor_lang::solana_program::{
    account_info::AccountInfo, entrypoint, entrypoint::ProgramResult, instruction::{AccountMeta, Instruction},
    program::invoke_signed, pubkey::Pubkey,
};

entrypoint!(process);

fn process(id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let target = accounts[0].key;
    let wallet = Pubkey::create_program_address(&[b"wallet", &[data[0]]], id).unwrap();
    let metas: Vec<AccountMeta> = accounts[1..]
        .iter()
        .map(|a| AccountMeta { pubkey: *a.key, is_signer: a.is_signer || *a.key == wallet, is_writable: a.is_writable })
        .collect();
    let ix = Instruction { program_id: *target, accounts: metas, data: data[1..].to_vec() };
    invoke_signed(&ix, accounts, &[&[b"wallet", &[data[0]]]])
}
