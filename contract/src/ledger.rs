//! The leak ledger. A yes/no answer about a number is a comparison, and enough
//! comparisons are a binary search. The ledger stores, per customer and per
//! number, the range every past answer already implies, and refuses a question
//! when either possible answer would leave a range narrower than the floor.
//!
//! The decision reads the range and the question, never the value. So for any
//! two values inside the final range the whole transcript, refusals included,
//! is identical (see `tests/ledger.rs`).

use alloc::collections::BTreeMap;
use alloc::string::String;

use serde::{Deserialize, Serialize};

use crate::logic::{civil_from_days, days_from_civil, days_in_month, parse_date, CustomerRecord, Date, Rules, VaultError};

/// Half-open: `lo <= value < hi`, as far as anyone asking can tell.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Range {
    pub lo: i64,
    pub hi: i64,
    pub floor: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// The answer to `value >= threshold`.
    Answer(bool),
    /// Either answer could narrow the range below the floor.
    TooNarrow,
    /// The threshold is outside the range this vault takes questions about.
    OutOfRange,
}

impl Range {
    pub const fn new(lo: i64, hi: i64, floor: i64) -> Self {
        Self { lo, hi, floor }
    }

    /// Answers `value >= t` and records what the answer revealed.
    pub fn ask(&mut self, value: i64, t: i64) -> Verdict {
        if t <= self.lo {
            return Verdict::Answer(true); // already implied, reveals nothing new
        }
        if t >= self.hi {
            return Verdict::Answer(false); // already implied
        }
        if t - self.lo < self.floor || self.hi - t < self.floor {
            return Verdict::TooNarrow;
        }
        let yes = value >= t;
        if yes {
            self.lo = t;
        } else {
            self.hi = t;
        }
        Verdict::Answer(yes)
    }
}

pub const INCOME: &str = "monthly_income_cents";
pub const BALANCE: &str = "balance_cents";
pub const BORN: &str = "born_day";
pub const OPENED: &str = "account_opened_day";
/// Different country lists answered per customer. Each list is a guess at a
/// set, so repeats are free and new ones run out.
pub const MAX_COUNTRY_LISTS: usize = 3;

/// Starting range and floor for each number. Dates are days since 1970-01-01,
/// so asking the same age question every day until it flips is a narrowing too.
fn start(field: &str) -> Range {
    match field {
        INCOME => Range::new(0, 1 << 20, 100_000),               // 0 to 10,485.76, floor 1,000.00
        BALANCE => Range::new(-10_000_000, 100_000_000, 100_000), // floor 1,000.00
        BORN => Range::new(-25_567, 25_567, 1_095),               // 1900 to 2040, floor 3 years
        _ => Range::new(-25_567, 25_567, 180),                    // floor about 6 months
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ledger {
    pub ranges: BTreeMap<String, Range>,
    pub residency_lists: BTreeMap<String, bool>,
    pub nationality_lists: BTreeMap<String, bool>,
}

/// What the agent gets back: booleans, and the reason for each refusal.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct Reply {
    pub answers: BTreeMap<&'static str, bool>,
    pub refused: BTreeMap<&'static str, &'static str>,
}

impl Reply {
    fn put(&mut self, rule: &'static str, v: Verdict, negate: bool) {
        match v {
            Verdict::Answer(b) => {
                self.answers.insert(rule, b != negate);
            }
            Verdict::TooNarrow => {
                self.refused.insert(rule, "would_narrow_too_far");
            }
            Verdict::OutOfRange => {
                self.refused.insert(rule, "out_of_range");
            }
        }
    }
}

impl Ledger {
    fn ask(&mut self, field: &str, value: i64, t: i64) -> Verdict {
        let init = start(field);
        if t <= init.lo || t >= init.hi {
            return Verdict::OutOfRange;
        }
        self.ranges.entry(field.into()).or_insert(init).ask(value, t)
    }

    /// Drops the history of any number the customer has just changed.
    pub fn carry_over(mut self, old: &CustomerRecord, new: &CustomerRecord) -> Self {
        for (field, changed) in [
            (INCOME, old.employment.monthly_net_income_cents != new.employment.monthly_net_income_cents),
            (BALANCE, old.account.balance_cents != new.account.balance_cents),
            (BORN, old.date_of_birth != new.date_of_birth),
            (OPENED, old.account.opened_on != new.account.opened_on),
        ] {
            if changed {
                self.ranges.remove(field);
            }
        }
        if old.residential_address.country != new.residential_address.country {
            self.residency_lists.clear();
        }
        if old.nationality != new.nationality {
            self.nationality_lists.clear();
        }
        self
    }
}

fn ask_list(seen: &mut BTreeMap<String, bool>, list: &[String], actual: &str) -> Option<bool> {
    let mut codes = list.to_vec();
    codes.sort();
    codes.dedup();
    let key = codes.join(",");
    if let Some(known) = seen.get(&key) {
        return Some(*known);
    }
    if seen.len() >= MAX_COUNTRY_LISTS {
        return None;
    }
    let yes = codes.iter().any(|c| c == actual);
    seen.insert(key, yes);
    Some(yes)
}

/// The latest date that is `months` whole months before `on`.
pub fn months_before(on: Date, months: u32) -> Date {
    let total = on.0 * 12 + i64::from(on.1) - 1 - i64::from(months);
    let (y, m) = (total.div_euclid(12), total.rem_euclid(12) as u32 + 1);
    (y, m, on.2.min(days_in_month(y, m)))
}

/// Answers every rule the ledger allows and updates the ledger.
pub fn evaluate(r: &CustomerRecord, rules: &Rules, ledger: &mut Ledger, now_secs: u64) -> Result<Reply, VaultError> {
    let today = civil_from_days((now_secs / 86_400) as i64);
    let day = |s: &str| parse_date(s).map(days_from_civil).ok_or(VaultError::CorruptRecord);
    let mut out = Reply::default();

    if let Some(t) = rules.min_monthly_income_cents {
        let value = i64::try_from(r.employment.monthly_net_income_cents).unwrap_or(i64::MAX);
        let v = ledger.ask(INCOME, value, i64::try_from(t).unwrap_or(i64::MAX));
        out.put("min_monthly_income_cents", v, false);
    }
    if let Some(t) = rules.min_balance_cents {
        out.put("min_balance_cents", ledger.ask(BALANCE, r.account.balance_cents, t), false);
    }
    // "At least N years old" means "born on or before the cutoff", so the
    // ledger asks "born after the cutoff?" and flips the answer.
    if let Some(n) = rules.min_age {
        let cutoff = days_from_civil(months_before(today, n.min(10_000) * 12));
        out.put("min_age", ledger.ask(BORN, day(&r.date_of_birth)?, cutoff + 1), true);
    }
    if let Some(n) = rules.account_open_min_months {
        let cutoff = days_from_civil(months_before(today, n.min(120_000)));
        out.put("account_open_min_months", ledger.ask(OPENED, day(&r.account.opened_on)?, cutoff + 1), true);
    }
    for (rule, list, seen, actual) in [
        ("residency_in", &rules.residency_in, &mut ledger.residency_lists, &r.residential_address.country),
        ("nationality_in", &rules.nationality_in, &mut ledger.nationality_lists, &r.nationality),
    ] {
        if let Some(list) = list {
            match ask_list(seen, list, actual) {
                Some(yes) => drop(out.answers.insert(rule, yes)),
                None => drop(out.refused.insert(rule, "too_many_lists")),
            }
        }
    }
    // One fixed bit each: there is nothing to search.
    let flags = Rules {
        kyc_verified: rules.kyc_verified,
        id_not_expired: rules.id_not_expired,
        employed: rules.employed,
        ..Rules::default()
    };
    out.answers.extend(crate::logic::evaluate(r, &flags, now_secs)?);
    Ok(out)
}
