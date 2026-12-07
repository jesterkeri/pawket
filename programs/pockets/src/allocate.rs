//! How one payment is split between the pockets. Pure, so it is tested without a chain.
//!
//! The rule (Joshua, 7 Dec): each funded pocket takes its share of the payment, up to
//! what it still needs. Inside a pocket the money trickles down: Bills fills its bills
//! by priority (worked out off chain), Goals fills its goals in order (`fill_goals`).
//! What a fully covered pocket cannot take goes to Spend, with the rounding; the app
//! then asks the user whether to keep it in Spend or move it to Buffer. Tax never
//! fills, so it always takes its share. Nothing is lost: the parts add up to the payment.

/// Pockets in the order they are stored. Spend is always last and is never in `order`.
pub const BILLS: usize = 0;
pub const TAX: usize = 1;
pub const GOALS: usize = 2;
pub const BUFFER: usize = 3;
pub const SPEND: usize = 4;
pub const FUNDED: usize = 4;
pub const BPS: u64 = 10_000;

/// The shares add up to at most 100%.
pub fn valid_shares(shares_bps: &[u16; FUNDED]) -> bool {
    shares_bps.iter().map(|&s| s as u64).sum::<u64>() <= BPS
}

/// The shares add up to at most 100% and the order names each funded pocket once.
pub fn valid_split(shares_bps: &[u16; FUNDED], order: &[u8; FUNDED]) -> bool {
    let mut seen = [false; FUNDED];
    for &p in order {
        let p = p as usize;
        if p >= FUNDED || seen[p] {
            return false;
        }
        seen[p] = true;
    }
    valid_shares(shares_bps)
}

/// Splits `amount`. `room[p]` is what funded pocket p can still take before it is fully
/// covered (u64::MAX when it has no target). Returns each funded pocket's part and
/// Spend's. Expects shares that passed `valid_split`.
pub fn split(amount: u64, shares_bps: &[u16; FUNDED], room: &[u64; FUNDED]) -> ([u64; FUNDED], u64) {
    let mut parts = [0u64; FUNDED];
    for p in 0..FUNDED {
        // At most `amount`, and all of them together too: the shares add up to at most 100%.
        let share = (amount as u128 * shares_bps[p] as u128 / BPS as u128) as u64;
        parts[p] = share.min(room[p]);
    }
    let given: u64 = parts.iter().sum();
    (parts, amount - given)
}

/// Fills goals in the order given, each up to its room. Expects `amount` to be at most
/// the rooms added up (the Goals pocket's room is that sum).
pub fn fill_goals(amount: u64, rooms: &[u64]) -> Vec<u64> {
    let mut left = amount;
    rooms
        .iter()
        .map(|&r| {
            let take = left.min(r);
            left -= take;
            take
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const NONE: u64 = u64::MAX;
    const DEFAULT_ORDER: [u8; 4] = [BILLS as u8, TAX as u8, GOALS as u8, BUFFER as u8];
    // The Split page's sample: Bills 40%, Tax 15%, Goals 10%, Buffer 5%, Spend 30%.
    const SHARES: [u16; 4] = [4000, 1500, 1000, 500];

    fn total(parts: &[u64; 4], spend: u64) -> u64 {
        parts.iter().sum::<u64>() + spend
    }

    #[test]
    fn no_targets_is_plain_shares() {
        let (p, s) = split(500_000_000, &SHARES, &[NONE; 4]);
        assert_eq!(p, [200_000_000, 75_000_000, 50_000_000, 25_000_000]);
        assert_eq!(s, 150_000_000);
    }

    #[test]
    fn a_covered_pocket_sends_its_share_to_spend() {
        // The example agreed with Joshua (option B row): rent covered, 500 USDC arrives.
        let room = [0, NONE, 380_000_000, NONE];
        let (p, s) = split(500_000_000, &SHARES, &room);
        assert_eq!(p, [0, 75_000_000, 50_000_000, 25_000_000]);
        assert_eq!(s, 350_000_000);
    }

    #[test]
    fn a_nearly_covered_pocket_takes_only_what_it_needs() {
        let room = [120, NONE, 30, 0];
        let (p, s) = split(1_000, &SHARES, &room);
        assert_eq!(p, [120, 150, 30, 0]);
        assert_eq!(s, 700);
    }

    #[test]
    fn everything_covered_sends_all_to_spend() {
        let (p, s) = split(1_000, &SHARES, &[0; 4]);
        assert_eq!(p, [0; 4]);
        assert_eq!(s, 1_000);
    }

    #[test]
    fn rounding_goes_to_spend_and_nothing_is_lost() {
        for amount in [0u64, 1, 2, 3, 7, 99, 101, 9_999, 10_001, 123_456_789, u64::MAX] {
            for room in [[NONE; 4], [0; 4], [1, 2, 3, 4], [5, 0, NONE, 1]] {
                let (p, s) = split(amount, &SHARES, &room);
                assert_eq!(total(&p, s), amount, "amount {amount} room {room:?}");
                for i in 0..4 {
                    assert!(p[i] <= room[i]);
                }
            }
        }
        // 1 unit at 40% rounds to 0: the unit goes to Spend.
        assert_eq!(split(1, &SHARES, &[NONE; 4]), ([0; 4], 1));
    }

    #[test]
    fn hundred_percent_shares_leave_spend_only_rounding() {
        let shares = [2500, 2500, 2500, 2500];
        let (p, s) = split(u64::MAX, &shares, &[NONE; 4]);
        assert_eq!(total(&p, s), u64::MAX);
        assert!(s < 4);
    }

    #[test]
    fn valid_split_rules() {
        assert!(valid_split(&SHARES, &DEFAULT_ORDER));
        assert!(valid_split(&[0; 4], &[3, 2, 1, 0]));
        assert!(valid_split(&[10_000, 0, 0, 0], &DEFAULT_ORDER));
        assert!(!valid_split(&[10_000, 1, 0, 0], &DEFAULT_ORDER));
        assert!(!valid_split(&[u16::MAX; 4], &DEFAULT_ORDER));
        assert!(!valid_split(&SHARES, &[0, 0, 1, 2]));
        assert!(!valid_split(&SHARES, &[0, 1, 2, 4]));
    }

    #[test]
    fn goals_fill_in_order_up_to_each_room() {
        assert_eq!(fill_goals(100, &[30, 50, NONE]), vec![30, 50, 20]);
        assert_eq!(fill_goals(10, &[0, 5, 5]), vec![0, 5, 5]);
        assert_eq!(fill_goals(0, &[3]), vec![0]);
        assert!(fill_goals(0, &[]).is_empty());
    }
}
