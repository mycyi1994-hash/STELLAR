# The guard on one page

[`contracts/guard/src/lib.rs`](../contracts/guard/src/lib.rs) is 1,139 lines, a fifth of them comments. This is the way through it: what a call does, in which order, what has to hold, and the test that fails if it does not. The tests are in [`test.rs`](../contracts/guard/src/test.rs) and [`corpus_test.rs`](../contracts/guard/src/corpus_test.rs); `cargo test -p orbit7-guard` runs them. A test of the repository checks that every name on this page exists.

## What one call does

```
checked_prices(assets)      fails with the reason        ┐
verdict(assets)             never fails                  ├─►  judge ─► judge_with
lastprice(asset)            SEP-40: a price, or None     ┘
```

`judge_with` goes through these steps, in this order:

| Step | Function | Reads |
| --- | --- | --- |
| 1. What the market is doing | `ClockClient::status` | MarketClock |
| 2. What each of the three sources says about every stock | `read` | Two SignedFeeds, Witness |
| 3. Whether that source's market has moved since it opened | `trading`, `opened` | `moved_at` of each source |
| 4. For each stock: put the three prices in one unit, after a split | `scale` | The ratios in force |
| 5. For each stock: whose price is new enough to vote | `current` | |
| 6. For each stock: which price is used, who agrees with it, how far apart they are | `vote`, `nearest_pair` | |
| 7. Whether USDC is worth a dollar | `dollar_check` | Reflector |
| 8. The first reason that applies: closed, stale, not trading, mismatch, dollar | end of `judge_with` | |

The rest of the file is the stock split (`announce_split`, `withdraw_split`, `apply_split`, and `shows`, which runs `judge_with` once more on the announced ratio) and the SEP-40 functions.

It calls five contracts. A price request writes nothing but the guard's own time to live, so there is nothing half-done for any of them to call back into.

## What always holds

**The price**

| Rule | Test |
| --- | --- |
| The price given is one that Chainlink's nodes signed, and another source is within the limit of it. All 5,832 combinations of nine price levels, three sources and who may vote | `the_price_is_always_a_signed_one_that_another_source_confirms` |
| One wrong source never gets through, whichever it is and however wrong | `one_wrong_source_never_gets_through` |
| The unsigned source is never the price, even in the middle | `a_witness_in_the_middle_is_not_the_price` |
| On the strict guard the unsigned source can hold back and never let through | `a_witness_that_only_holds_back` |
| A gap exactly at the limit passes, one step more does not | `a_gap_exactly_at_the_limit_passes_and_one_step_more_does_not` |
| Absurd numbers are a disagreement, not a crash | `absurd_prices_are_disagreements` |
| 745 recorded minutes get the answer the published measurements say | `the_replay_and_the_contract_give_the_same_answers` |

**The hour**

| Rule | Test |
| --- | --- |
| A closed market has no price | `a_closed_market_has_no_price` |
| Shut without notice: nothing moves, so there is no price, until something does | `an_unannounced_closure_is_not_trading`, `an_unannounced_closure_lasts_until_something_moves` |
| One stock halted while the market trades has no price | `a_halted_stock_has_no_price` |
| Friday's price does not count on Sunday night | `fridays_price_does_not_vote_on_sunday_night` |
| Every age limit holds to the second | `every_age_limit_holds_to_the_second` |

**The sources**

| Rule | Test |
| --- | --- |
| A source that fails, is missing or answers nonsense is a missing vote and nothing else | `a_source_that_cannot_answer_is_a_missing_vote`, `a_source_that_answers_nonsense_is_a_missing_vote` |
| One bad stock stops the basket it is in, and no other | `one_bad_stock_stops_a_basket_but_not_the_others` |
| USDC off its peg stops every price | `a_dollar_off_its_peg_stops_every_price` |

**A stock split**

| Rule | Test |
| --- | --- |
| A split the sources count differently stops the price | `a_split_the_feeds_count_differently_stops_the_price` |
| Announced, waited for and shown by the signed prices, it comes back, in the same unit as before | `a_split_announced_and_shown_brings_the_price_back` |
| The keys that announce cannot set a ratio the signed prices do not show | `watchers_cannot_set_a_ratio_the_signed_prices_do_not_show` |
| Over 400 random days, a ratio goes in only when it is the split that happened | `on_random_days_a_ratio_goes_in_only_when_the_signed_prices_show_it` |
| Only a watcher announces, and any watcher calls it off | `a_split_is_announced_and_called_off_by_watchers_only` |

**The contract itself**

| Rule | Test |
| --- | --- |
| There is no admin and no upgrade function: nothing in the file sets the configuration after `__constructor` | (read it: `Key::Config` is written once) |
| A configuration that could not protect anybody cannot be deployed | `a_guard_that_could_not_do_its_job_cannot_be_deployed` |
| Whoever uses it keeps it alive | `every_use_keeps_the_guard_alive` |

## What it relies on

The guard decides between prices. That a signed price really was signed is [`contracts/signed`](../contracts/signed/src/lib.rs)'s work, the calendar is [`contracts/session`](../contracts/session/src/lib.rs)'s, and both are fuzzed (`report`, `session`), as is the guard's own arithmetic (`gap`). What is left to trust after all of it is in [SECURITY.md](../SECURITY.md).
