//! Pure reward / multiplier / fee math. No Solana types so it is trivially unit-testable.

pub const BPS: u64 = 10_000; // 1.0x
pub const MIN_MULTIPLIER_BPS: u32 = 10_000; // multipliers can only boost (omitting the PDA can never help a staker)
pub const MAX_MULTIPLIER_BPS: u32 = 100_000; // 10.0x
pub const PRECISION: u128 = 1_000_000_000_000; // 1e12
pub const SECONDS_PER_DAY: u128 = 86_400;
pub const MAX_LOCKUP_SECONDS: i64 = 365 * 86_400;

/// Accumulator increase (reward per 1.0x NFT, scaled by PRECISION) for elapsed seconds.
pub fn acc_increment(elapsed: i64, daily_emission_per_nft: u64) -> Option<u128> {
    if elapsed <= 0 {
        return Some(0);
    }
    (elapsed as u128)
        .checked_mul(daily_emission_per_nft as u128)?
        .checked_mul(PRECISION)?
        .checked_div(SECONDS_PER_DAY)
}

/// Reward debt snapshot for a stake of weight weight_bps at accumulator acc.
pub fn reward_debt(weight_bps: u32, acc: u128) -> Option<u128> {
    (weight_bps as u128).checked_mul(acc)
}

/// Pending reward (token base units) for a stake.
pub fn pending(weight_bps: u32, acc: u128, debt: u128) -> Option<u64> {
    let scaled = (weight_bps as u128).checked_mul(acc)?.checked_sub(debt)?;
    let v = scaled / ((BPS as u128) * PRECISION);
    u64::try_from(v).ok()
}

/// Total platform fee for touching n NFTs in one tx: min(n * per_nft, cap).
pub fn total_fee(n: u64, fee_per_nft: u64, max_fee_per_tx: u64) -> u64 {
    n.saturating_mul(fee_per_nft).min(max_fee_per_tx)
}

/// Fee charged by the (prior_in_tx + 1)-th fee-bearing instruction of a tx, so that the sum over the
/// whole tx equals total_fee(n, ..) (i.e. the per-tx cap holds across batched instructions).
pub fn marginal_fee(prior_in_tx: u64, fee_per_nft: u64, max_fee_per_tx: u64) -> u64 {
    let before = total_fee(prior_in_tx, fee_per_nft, max_fee_per_tx);
    let after = total_fee(prior_in_tx.saturating_add(1), fee_per_nft, max_fee_per_tx);
    after - before
}

/// Whether a stake can leave via the normal path.
pub fn is_unlocked(now: i64, staked_at: i64, lockup_seconds: i64, paused: bool) -> bool {
    paused || now >= staked_at.saturating_add(lockup_seconds)
}

/// Emergency exit: lockup is bypassed when the pool is paused or its reward vault is empty.
pub fn emergency_allowed(now: i64, staked_at: i64, lockup_seconds: i64, paused: bool, vault_amount: u64) -> bool {
    vault_amount == 0 || is_unlocked(now, staked_at, lockup_seconds, paused)
}

pub fn valid_multiplier(bps: u32) -> bool {
    (MIN_MULTIPLIER_BPS..=MAX_MULTIPLIER_BPS).contains(&bps)
}

#[cfg(test)]
mod tests {
    use super::*;
    const DAY: i64 = 86_400;
    const TEN: u64 = 10_000_000_000; // 10 tokens @ 9 decimals

    fn accrue(secs: i64, daily: u64, w: u32) -> u64 {
        let acc = acc_increment(secs, daily).unwrap();
        pending(w, acc, 0).unwrap()
    }

    #[test]
    fn one_day_at_1x_pays_daily_emission() {
        assert_eq!(accrue(DAY, TEN, 10_000), TEN);
    }

    #[test]
    fn multipliers_scale_linearly() {
        assert_eq!(accrue(DAY, TEN, 30_000), 3 * TEN); // 1:1 = 3.0x
        assert_eq!(accrue(DAY, TEN, 15_000), TEN * 3 / 2); // rare = 1.5x
        assert_eq!(accrue(2 * DAY, TEN, 100_000), 20 * TEN); // 10x cap
    }

    #[test]
    fn per_second_accrual() {
        assert_eq!(accrue(DAY / 2, TEN, 10_000), TEN / 2);
        assert_eq!(accrue(1, 86_400, 10_000), 1);
        assert_eq!(accrue(0, TEN, 10_000), 0);
        assert_eq!(accrue(-5, TEN, 10_000), 0);
    }

    #[test]
    fn debt_makes_claims_incremental() {
        let acc1 = acc_increment(DAY, TEN).unwrap();
        let debt = reward_debt(20_000, acc1).unwrap();
        let acc2 = acc1 + acc_increment(DAY, TEN).unwrap();
        assert_eq!(pending(20_000, acc2, debt).unwrap(), 2 * TEN);
    }

    #[test]
    fn emission_change_not_retroactive() {
        let acc1 = acc_increment(DAY, TEN).unwrap();
        let acc2 = acc1 + acc_increment(DAY, 10 * TEN).unwrap();
        assert_eq!(pending(10_000, acc2, 0).unwrap(), 11 * TEN);
    }

    #[test]
    fn fee_is_flat_and_capped() {
        let per = 200_000; // 0.0002 SOL
        let cap = 1_000_000; // 0.001 SOL
        assert_eq!(total_fee(1, per, cap), per);
        assert_eq!(total_fee(4, per, cap), 4 * per);
        assert_eq!(total_fee(5, per, cap), cap);
        assert_eq!(total_fee(50, per, cap), cap);
        assert_eq!(total_fee(u64::MAX, per, cap), cap);
    }

    #[test]
    fn marginal_fees_sum_to_capped_total() {
        let (per, cap) = (200_000u64, 1_000_000u64);
        for n in 0..20u64 {
            let sum: u64 = (0..n).map(|k| marginal_fee(k, per, cap)).sum();
            assert_eq!(sum, total_fee(n, per, cap), "n={n}");
        }
        assert_eq!(marginal_fee(10, per, cap), 0);
        // odd cap that doesn't divide evenly
        let sum: u64 = (0..7).map(|k| marginal_fee(k, 300, 1_000)).sum();
        assert_eq!(sum, 1_000);
    }

    #[test]
    fn lockup_rules() {
        assert!(!is_unlocked(100, 0, 7 * DAY, false));
        assert!(is_unlocked(7 * DAY, 0, 7 * DAY, false));
        assert!(is_unlocked(100, 0, 7 * DAY, true)); // paused lifts lockup
        assert!(!emergency_allowed(100, 0, 7 * DAY, false, 5));
        assert!(emergency_allowed(100, 0, 7 * DAY, false, 0)); // empty vault -> never trapped
    }

    #[test]
    fn multiplier_bounds() {
        assert!(valid_multiplier(10_000));
        assert!(valid_multiplier(100_000));
        assert!(!valid_multiplier(9_999));
        assert!(!valid_multiplier(100_001));
    }

    #[test]
    fn no_overflow_for_realistic_extremes() {
        // 100k tokens / NFT / day @ 9 decimals, 10 years, 10x multiplier
        let daily = 100_000 * 1_000_000_000u64;
        let acc = acc_increment(3650 * DAY, daily).unwrap();
        assert!(reward_debt(100_000, acc).is_some());
        assert_eq!(pending(100_000, acc, 0).unwrap(), daily * 36_500);
    }

    #[test]
    fn overflow_is_reported_not_wrapped() {
        assert!(acc_increment(i64::MAX, u64::MAX).is_none());
        assert!(reward_debt(100_000, u128::MAX).is_none());
    }
}
