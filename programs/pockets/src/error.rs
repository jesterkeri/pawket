use anchor_lang::prelude::*;

#[error_code]
pub enum PocketsError {
    #[msg("The shares add up to more than 100%, or the order does not name each pocket once")]
    BadSplit,
    #[msg("The amount must be more than zero")]
    ZeroAmount,
    #[msg("That pocket cannot be used here")]
    BadPocket,
    #[msg("The pocket does not hold that much")]
    NotEnough,
    #[msg("The invoice is not open")]
    InvoiceNotOpen,
    #[msg("The payment does not match the invoice amount")]
    WrongAmount,
    #[msg("A goal account is not one of this profile's goals, is repeated, or is out of order")]
    BadGoal,
    #[msg("This goal is locked until its date")]
    GoalLocked,
    #[msg("A locked goal's date can only move later")]
    LockShortened,
    #[msg("A payment must name every one of the owner's goals")]
    MissingGoals,
    #[msg("No more goals can be added")]
    TooManyGoals,
    #[msg("Amounts overflowed")]
    Overflow,
    #[msg("This token is not the one Pawket profiles hold")]
    WrongMint,
}
