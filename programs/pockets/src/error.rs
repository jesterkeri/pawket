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
    #[msg("Amounts overflowed")]
    Overflow,
}
