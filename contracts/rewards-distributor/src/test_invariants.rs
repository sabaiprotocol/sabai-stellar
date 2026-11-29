#![cfg(test)]

//! The accounting, checked against generated histories rather than chosen ones.
//!
//! Every example test in `test.rs` is a history somebody thought of. The bug
//! this contract shipped with was a history nobody had: move the shares away,
//! collect elsewhere, move them back. So this test generates the histories -
//! any interleaving of transfers, burns, rounds, claims and settles among a
//! handful of holders - and after every single step compares the contract with
//! a model that is too simple to be wrong: each round credits each holder
//! `balance * delta`, and nothing else ever changes what a holder is entitled
//! to.
//!
//! The generator is a few lines of seeded arithmetic rather than a property
//! testing crate, so the histories are the same on every machine and a failure
//! names the seed that reproduces it.

extern crate std;

use crate::test::{holder, pool, setup, Setup, ROUND, TOTAL_SHARES};
use soroban_sdk::{token, Address, Env};
use std::{format, vec::Vec};

/// Same scale as the contract's accumulator.
const SCALE: i128 = 1_000_000_000_000;
const HOLDERS: usize = 4;
const HISTORIES: u64 = 48;
const STEPS_PER_HISTORY: usize = 32;

/// SplitMix64: small, well distributed, and identical everywhere.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// A value in `0..n`.
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }

    fn holder(&mut self) -> usize {
        self.below(HOLDERS as u64) as usize
    }
}

#[derive(Clone, Copy, Debug)]
enum Step {
    /// Move up to `amount` shares between two holders (or one and itself).
    Transfer {
        from: usize,
        to: usize,
        amount: i128,
    },
    /// Destroy up to `amount` of a holder's shares.
    Burn {
        who: usize,
        amount: i128,
    },
    /// The issuer distributes a round.
    Deposit(i128),
    Claim(usize),
    Settle(usize),
}

/// Weighted towards the two things that have to interleave for the accounting
/// to be exercised: shares moving, and rounds arriving.
fn step(rng: &mut Rng) -> Step {
    match rng.below(11) {
        0..=3 => Step::Transfer {
            from: rng.holder(),
            to: rng.holder(),
            amount: 1 + rng.below(400) as i128,
        },
        4 => Step::Burn {
            who: rng.holder(),
            amount: 1 + rng.below(50) as i128,
        },
        5..=7 => Step::Deposit(1 + rng.below(3 * ROUND as u64) as i128),
        8..=9 => Step::Claim(rng.holder()),
        _ => Step::Settle(rng.holder()),
    }
}

/// What the contract should agree with, kept in plain integers.
struct Model {
    balance: [i128; HOLDERS],
    /// Entitlement, still multiplied by `SCALE`: never rounded.
    entitled: [i128; HOLDERS],
    claimed: [i128; HOLDERS],
    /// How many times the contract has re-stamped each position. Each stamp
    /// rounds down once, so this bounds how far below the model it may sit.
    stamps: [i128; HOLDERS],
    deposited: i128,
}

fn check(s: &Setup, who: &[Address; HOLDERS], m: &Model, context: &str) {
    let mut claimable_total = 0;
    for (i, holder) in who.iter().enumerate() {
        let claimable = s.rewards.claimable(holder);
        claimable_total += claimable;
        let paid_or_due = m.claimed[i] + claimable;
        let exact = m.entitled[i] / SCALE;

        // Never a stroop more than the holder earned...
        assert!(
            paid_or_due <= exact,
            "{context}: holder {i} is credited {paid_or_due}, earned {exact}"
        );
        // ...and short of it only by rounding, once per stamp.
        assert!(
            paid_or_due >= exact - m.stamps[i] - 1,
            "{context}: holder {i} is credited {paid_or_due}, earned {exact}"
        );
        // The position is the balance. This is the property the accounting
        // lacked while it depended on somebody calling `settle`.
        assert_eq!(
            s.rewards.position(holder).balance,
            m.balance[i],
            "{context}: position of holder {i}"
        );
        assert_eq!(
            s.shares.balance(holder),
            m.balance[i],
            "{context}: balance of holder {i}"
        );
    }

    let claimed_total: i128 = m.claimed.iter().sum();
    assert_eq!(pool(s), m.deposited - claimed_total, "{context}: pool");
    assert_eq!(
        s.rewards.outstanding(),
        m.deposited - claimed_total,
        "{context}: outstanding"
    );
    // Solvency: what every holder could take right now is in the pool.
    assert!(
        claimable_total <= pool(s),
        "{context}: holders can claim {claimable_total}, pool holds {}",
        pool(s)
    );
}

fn run_history(seed: u64) {
    let env = Env::default();
    let s = setup(&env);
    // The whole supply is in the holders' hands, so every round is fully owed
    // and any over-payment would have to come out of someone else's share.
    let who: [Address; HOLDERS] = [
        holder(&s, 400),
        holder(&s, 300),
        holder(&s, 200),
        holder(&s, 100),
    ];
    token::StellarAssetClient::new(&env, &s.payment.address).mint(&s.admin, &(200 * ROUND));
    let mut m = Model {
        balance: [400, 300, 200, 100],
        entitled: [0; HOLDERS],
        claimed: [0; HOLDERS],
        stamps: [1; HOLDERS],
        deposited: 0,
    };
    check(&s, &who, &m, &format!("seed {seed}, before any step"));

    let mut rng = Rng(seed);
    for n in 0..STEPS_PER_HISTORY {
        let step = step(&mut rng);
        match step {
            Step::Transfer { from, to, amount } => {
                let amount = amount.min(m.balance[from]);
                s.shares.transfer(&who[from], &who[to], &amount);
                if from != to && amount > 0 {
                    m.balance[from] -= amount;
                    m.balance[to] += amount;
                    m.stamps[from] += 1;
                    m.stamps[to] += 1;
                }
            }
            Step::Burn { who: i, amount } => {
                let amount = amount.min(m.balance[i]);
                s.shares.burn(&who[i], &amount);
                if amount > 0 {
                    m.balance[i] -= amount;
                    m.stamps[i] += 1;
                }
            }
            Step::Deposit(amount) => {
                s.rewards.deposit(&s.admin, &amount);
                // The contract's own rounding of the round, reproduced: the
                // dust of this division stays in the pool for good.
                let delta = amount * SCALE / TOTAL_SHARES;
                for i in 0..HOLDERS {
                    m.entitled[i] += m.balance[i] * delta;
                }
                m.deposited += amount;
            }
            Step::Claim(i) => {
                let before = s.payment.balance(&who[i]);
                if s.rewards.claimable(&who[i]) > 0 {
                    s.rewards.claim(&who[i]);
                } else {
                    assert!(s.rewards.try_claim(&who[i]).is_err());
                }
                m.claimed[i] += s.payment.balance(&who[i]) - before;
                m.stamps[i] += 1;
            }
            Step::Settle(i) => {
                s.rewards.settle(&who[i]);
                m.stamps[i] += 1;
            }
        }
        check(
            &s,
            &who,
            &m,
            &format!("seed {seed}, after step {n} ({step:?})"),
        );
    }

    // Whatever happened, everyone can still be paid in full.
    for holder in &who {
        if s.rewards.claimable(holder) > 0 {
            s.rewards.claim(holder);
        }
    }
}

#[test]
fn no_history_pays_more_than_was_earned() {
    for seed in 0..HISTORIES {
        run_history(seed);
    }
}

/// The generator has to be able to produce the shape of history that broke the
/// old accounting, or the test above proves less than it claims: shares leave
/// an address, a round is distributed, and the shares come back.
#[test]
fn the_generated_histories_include_the_round_trip() {
    let mut round_trips = 0;
    for seed in 0..HISTORIES {
        let mut rng = Rng(seed);
        let steps: Vec<Step> = (0..STEPS_PER_HISTORY).map(|_| step(&mut rng)).collect();
        for (i, first) in steps.iter().enumerate() {
            let Step::Transfer { from, to, .. } = *first else {
                continue;
            };
            if from == to {
                continue;
            }
            let rest = &steps[i + 1..];
            let Some(round) = rest.iter().position(|s| matches!(s, Step::Deposit(_))) else {
                continue;
            };
            if rest[round..].iter().any(
                |s| matches!(*s, Step::Transfer { from: f, to: t, .. } if f == to && t == from),
            ) {
                round_trips += 1;
            }
        }
    }
    assert!(round_trips > HISTORIES, "only {round_trips} round trips");
}
