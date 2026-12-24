use twenty_questions_vault::ledger::{evaluate, months_before, Ledger, Range, Reply, Verdict, BORN, INCOME};
use twenty_questions_vault::logic::*;

const CUSTOMER: &[u8] = include_bytes!("../examples/customer.json");
const NOW: u64 = 1_798_070_400; // 2026-12-24

fn customer() -> CustomerRecord {
    parse_record(CUSTOMER).unwrap()
}

fn ask(l: &mut Ledger, r: &CustomerRecord, rules: &str, now: u64) -> Reply {
    let rules = parse_rules(format!("{{\"rules\":{rules}}}").as_bytes()).unwrap();
    evaluate(r, &rules, l, now).unwrap()
}

fn with_income(cents: u64) -> CustomerRecord {
    let mut r = customer();
    r.employment.monthly_net_income_cents = cents;
    r
}

/// The attack: always ask about the middle of what is still possible.
#[test]
fn starter_vault_leaks_the_salary_in_twenty_questions() {
    let r = customer();
    let (mut lo, mut hi, mut asked) = (0u64, 1u64 << 20, 0);
    while hi - lo > 1 {
        let mid = (lo + hi) / 2;
        let rules = Rules { min_monthly_income_cents: Some(mid), ..Rules::default() };
        if twenty_questions_vault::logic::evaluate(&r, &rules, NOW).unwrap()["min_monthly_income_cents"] { lo = mid } else { hi = mid }
        asked += 1;
    }
    assert_eq!((lo, asked), (385_000, 20));
}

#[test]
fn ledger_stops_the_same_attack_on_question_four() {
    let (r, mut l) = (customer(), Ledger::default());
    let (mut lo, mut hi, mut answered) = (0i64, 1i64 << 20, 0);
    loop {
        let mid = (lo + hi) / 2;
        match ask(&mut l, &r, &format!("{{\"min_monthly_income_cents\":{mid}}}"), NOW).answers.get("min_monthly_income_cents") {
            Some(true) => lo = mid,
            Some(false) => hi = mid,
            None => break,
        }
        answered += 1;
    }
    assert_eq!((answered, lo, hi), (3, 262_144, 393_216));
}

/// Tiny xorshift so the tests need no extra crate.
fn rng(seed: &mut u64) -> u64 {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    *seed
}

/// The main claim. Random questions, then every probed value in the final
/// range must replay to exactly the same transcript, refusals included.
#[test]
fn transcript_is_identical_for_every_value_in_the_final_range() {
    let mut seed = 0x9E37_79B9_7F4A_7C15;
    for _ in 0..2_000 {
        let secret = (rng(&mut seed) % (1 << 20)) as i64;
        let questions: Vec<i64> = (0..60).map(|_| (rng(&mut seed) % (1 << 20)) as i64).collect();
        let run = |v: i64| {
            let mut range = Range::new(0, 1 << 20, 100_000);
            let log: Vec<Verdict> = questions.iter().map(|q| range.ask(v, *q)).collect();
            (log, range)
        };
        let (log, range) = run(secret);
        assert!(range.lo <= secret && secret < range.hi);
        assert!(range.hi - range.lo >= 100_000);
        for _ in 0..20 {
            let other = range.lo + (rng(&mut seed) as i64 & i64::MAX) % (range.hi - range.lo);
            assert_eq!(run(other), (log.clone(), range));
        }
        assert_eq!(run(range.lo), (log.clone(), range));
        assert_eq!(run(range.hi - 1), (log, range));
    }
}

#[test]
fn honest_check_is_answered_in_full() {
    let mut l = Ledger::default();
    let rules = r#"{"min_age":18,"residency_in":["GB","IE"],"kyc_verified":true,"id_not_expired":true,"min_monthly_income_cents":300000,"account_open_min_months":12}"#;
    let out = ask(&mut l, &customer(), rules, NOW);
    assert!(out.refused.is_empty());
    assert_eq!(out.answers.len(), 6);
    assert!(out.answers.values().all(|a| *a));
    let after = l.clone();
    assert_eq!(ask(&mut l, &customer(), rules, NOW), out);
    assert_eq!(l, after, "asking again reveals nothing new");
}

#[test]
fn asking_daily_until_a_birthday_does_not_reveal_it() {
    let r = customer(); // born 1990-04-12, turns 37 on 2027-04-12
    let mut l = Ledger::default();
    for d in 0..400 {
        ask(&mut l, &r, r#"{"min_age":37}"#, NOW + d * 86_400);
    }
    let range = l.ranges[BORN];
    assert!(range.hi - range.lo >= 1_095);
}

#[test]
fn date_cutoffs_match_the_starter_rules() {
    let mut on = days_from_civil((2023, 12, 1));
    while on < days_from_civil((2024, 4, 2)) {
        let today = civil_from_days(on);
        assert_eq!(days_from_civil(today), on);
        for d in days_from_civil((2003, 1, 1))..days_from_civil((2009, 1, 1)) {
            let date = civil_from_days(d);
            assert_eq!(age_years(date, today) >= 18, d <= days_from_civil(months_before(today, 216)), "{date:?} {today:?}");
            assert_eq!(whole_months(date, today) >= 200, d <= days_from_civil(months_before(today, 200)), "{date:?} {today:?}");
        }
        on += 1;
    }
}

#[test]
fn country_lists_run_out() {
    let (r, mut l) = (customer(), Ledger::default());
    for c in ["FR", "DE", "US"] {
        assert_eq!(ask(&mut l, &r, &format!("{{\"residency_in\":[\"{c}\"]}}"), NOW).answers["residency_in"], false);
    }
    assert_eq!(ask(&mut l, &r, r#"{"residency_in":["GB"]}"#, NOW).refused["residency_in"], "too_many_lists");
    assert_eq!(ask(&mut l, &r, r#"{"residency_in":["DE"]}"#, NOW).answers["residency_in"], false);
}

#[test]
fn out_of_range_questions_do_not_depend_on_the_value() {
    for income in [0, 385_000, 5_000_000] {
        let out = ask(&mut Ledger::default(), &with_income(income), r#"{"min_monthly_income_cents":2000000}"#, NOW);
        assert_eq!(out.refused["min_monthly_income_cents"], "out_of_range");
    }
}

#[test]
fn new_salary_starts_a_new_range_but_same_salary_does_not() {
    let (r, mut l) = (customer(), Ledger::default());
    ask(&mut l, &r, r#"{"min_monthly_income_cents":300000,"min_age":18}"#, NOW);
    assert_eq!(l.clone().carry_over(&r, &r), l);
    let moved = l.clone().carry_over(&r, &with_income(500_000));
    assert!(!moved.ranges.contains_key(INCOME));
    assert!(moved.ranges.contains_key(BORN));
}
