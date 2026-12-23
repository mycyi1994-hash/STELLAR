extern crate std;
use super::*;
use soroban_sdk::testutils::Address as _;
use std::vec::Vec as StdVec;

/// One whole token or dollar (7 decimals).
const D: i128 = 10_000_000;

/// A feed that says what a test tells it to: a price, none (0), or a failure (below 0).
#[contract]
pub struct MockFeed;

#[contractimpl]
impl MockFeed {
    pub fn set(env: Env, price: i128) {
        env.storage().instance().set(&0u32, &price);
    }
    pub fn lastprice(env: Env, _asset: Asset) -> Option<PriceData> {
        let p: i128 = env.storage().instance().get(&0u32).unwrap_or(0);
        if p < 0 {
            panic!("the feed fails");
        }
        if p == 0 {
            return None;
        }
        Some(PriceData {
            price: p,
            timestamp: env.ledger().timestamp(),
        })
    }
    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&1u32).unwrap_or(8)
    }
    pub fn set_decimals(env: Env, d: u32) {
        env.storage().instance().set(&1u32, &d);
    }
}

/// A market clock that says what a test tells it to: closed (the default), open (0), or a failure.
#[contract]
pub struct MockClock;

#[contractimpl]
impl MockClock {
    pub fn set(env: Env, state: u32) {
        env.storage().instance().set(&0u32, &state);
    }
    pub fn status(env: Env) -> MarketStatus {
        let state: u32 = env.storage().instance().get(&0u32).unwrap_or(CLOSED);
        if state == BROKEN {
            panic!("the clock fails");
        }
        MarketStatus {
            state,
            stretch_open: 0,
            closes_at: 0,
            next_open: 0,
            regular_open: 0,
            last_regular_open: 0,
        }
    }
}
const OPEN: u32 = 0;
const CLOSED: u32 = 1;
const BROKEN: u32 = 99;

/// A token that only says how many decimals it has, for pools that are never traded.
#[contract]
pub struct Decimals;

#[contractimpl]
impl Decimals {
    pub fn __constructor(env: Env, d: u32) {
        env.storage().instance().set(&0u32, &d);
    }
    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&0u32).unwrap_or(7)
    }
}

struct T {
    env: Env,
    pool: BinPoolClient<'static>,
    feed: MockFeedClient<'static>,
    clock: MockClockClient<'static>,
    x: token::Client<'static>,
    y: token::Client<'static>,
    cfg: Config,
}

fn config(env: &Env) -> (Config, MockFeedClient<'static>) {
    let admin = Address::generate(env);
    let feed = env.register(MockFeed, ());
    let cfg = Config {
        clock: env.register(MockClock, ()),
        token_x: env
            .register_stellar_asset_contract_v2(admin.clone())
            .address(),
        token_y: env.register_stellar_asset_contract_v2(admin).address(),
        feed: feed.clone(),
        bin_step_bps: 10,
        base_price: 100 * D,
        fee_bps: 10,
        closed_fee_bps: 30,
        band_bps: 200,
        capture_bps: 8_000,
    };
    (cfg, MockFeedClient::new(env, &feed))
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    let (cfg, feed) = config(&env);
    let pool = BinPoolClient::new(&env, &env.register(BinPool, (cfg.clone(), 0i32)));
    T {
        x: token::Client::new(&env, &cfg.token_x),
        y: token::Client::new(&env, &cfg.token_y),
        clock: MockClockClient::new(&env, &cfg.clock),
        env,
        pool,
        feed,
        cfg,
    }
}

impl T {
    /// A new account with `x` tokens and `y` dollars.
    fn user(&self, x: i128, y: i128) -> Address {
        let u = Address::generate(&self.env);
        token::StellarAssetClient::new(&self.env, &self.cfg.token_x).mint(&u, &x);
        token::StellarAssetClient::new(&self.env, &self.cfg.token_y).mint(&u, &y);
        u
    }
    fn offers(&self, list: &[(i32, i128, i128)]) -> Vec<Offer> {
        let mut v = Vec::new(&self.env);
        for &(id, x, y) in list {
            v.push_back(Offer { id, x, y });
        }
        v
    }
    fn takes(&self, list: &[(i32, i128)]) -> Vec<Take> {
        let mut v = Vec::new(&self.env);
        for &(id, shares) in list {
            v.push_back(Take { id, shares });
        }
        v
    }
    fn bin(&self, id: i32) -> BinView {
        self.pool.bins(&id, &id).get(0).unwrap()
    }
    /// The pool's books against what the two tokens say it holds, and the side each bin is on.
    fn check(&self) {
        let info = self.pool.info();
        assert_eq!(info.x, self.x.balance(&self.pool.address));
        assert_eq!(info.y, self.y.balance(&self.pool.address));
        let (mut x, mut y) = (0i128, 0i128);
        for b in self.pool.bins(&-90, &90).iter() {
            x += b.x;
            y += b.y;
            assert!(b.x >= 0 && b.y >= 0 && b.shares >= 0);
            if b.id > info.active {
                assert_eq!(b.y, 0, "dollars above the active bin {}", info.active);
            }
            if b.id < info.active {
                assert_eq!(b.x, 0, "the token below the active bin {}", info.active);
            }
        }
        assert_eq!((x, y), (info.x, info.y));
    }
}

/// What a refused call returns, for the error it was refused with.
fn err<T>(e: Error) -> Result<T, Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
    Err(Ok(soroban_sdk::Error::from_contract_error(e as u32)))
}

/// The feed's price for `dollars` and cents: 8 decimals.
fn feed_price(cents: i128) -> i128 {
    cents * 1_000_000
}

#[test]
fn a_bin_is_one_price_and_the_next_is_one_step_up() {
    let t = setup();
    let at = |id: i32| t.bin(id).price;
    // Both tokens have 7 decimals, so the pool's price is the dollar price times SCALE.
    assert_eq!(at(0), 100 * SCALE);
    assert_eq!(at(1), 100 * SCALE + SCALE / 10);
    // A step down undoes a step up, to twelve digits.
    let down = at(-1);
    assert!((down * 1001 / 1000 - 100 * SCALE).abs() < SCALE / 1_000_000_000);
    let mut last = at(-MAX_ID);
    assert!(last > 0);
    for id in [-500, -1, 0, 1, 500, MAX_ID] {
        assert!(at(id) > last);
        last = at(id);
    }
    // 1.001^1000 = 2.7169...
    assert_eq!(at(MAX_ID) / (SCALE / 1000), 271_692);
    assert_eq!(t.pool.config(), t.cfg);
}

#[test]
fn a_pool_needs_a_configuration_that_can_work() {
    let env = Env::default();
    let (good, _) = config(&env);
    let bad = |change: &dyn Fn(&mut Config), active: i32| {
        let mut cfg = good.clone();
        change(&mut cfg);
        let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            env.register(BinPool, (cfg, active));
        }));
        assert!(made.is_err());
    };
    bad(&|c| c.bin_step_bps = 0, 0);
    bad(&|c| c.bin_step_bps = MAX_STEP_BPS + 1, 0);
    bad(&|c| c.base_price = 0, 0);
    bad(&|c| c.fee_bps = 5_001, 0);
    bad(&|c| c.closed_fee_bps = 5_001, 0);
    bad(&|c| c.band_bps = 10_000, 0);
    bad(&|c| c.capture_bps = 10_001, 0);
    bad(&|c| c.token_y = c.token_x.clone(), 0);
    bad(&|_| {}, MAX_ID + 1);
    // A price too large to carry to the top bin.
    bad(&|c| c.base_price = i128::MAX / 1_000, 0);
    // Tokens that do not have Stellar's 7 decimals, or a feed with more than the pool computes with.
    for d in [0u32, 6, 8, 18] {
        let other = env.register(Decimals, (d,));
        bad(&|c| c.token_x = other.clone(), 0);
        bad(&|c| c.token_y = other.clone(), 0);
    }
    MockFeedClient::new(&env, &good.feed).set_decimals(&19);
    bad(&|_| {}, 0);
    MockFeedClient::new(&env, &good.feed).set_decimals(&8);
    // A clock that does not answer, and an address that is no clock.
    MockClockClient::new(&env, &good.clock).set(&BROKEN);
    bad(&|_| {}, 0);
    MockClockClient::new(&env, &good.clock).set(&CLOSED);
    bad(&|c| c.clock = c.feed.clone(), 0);
    // The widest step and the largest fees that are allowed do make a pool.
    let mut edge = good.clone();
    edge.bin_step_bps = MAX_STEP_BPS;
    edge.fee_bps = 5_000;
    edge.band_bps = 9_999;
    edge.capture_bps = 10_000;
    let pool = BinPoolClient::new(&env, &env.register(BinPool, (edge, -MAX_ID)));
    assert_eq!(pool.info().active, -MAX_ID);
}

#[test]
fn an_empty_bin_takes_the_side_its_place_allows() {
    let t = setup();
    let u = t.user(100 * D, 10_000 * D);
    // Dollars above the active bin, or the token below it, would be an order that crosses the price.
    assert_eq!(
        t.pool.try_add(&u, &t.offers(&[(1, 0, D)])),
        err(Error::WrongSide)
    );
    assert_eq!(
        t.pool.try_add(&u, &t.offers(&[(-1, D, 0)])),
        err(Error::WrongSide)
    );
    // The active bin takes either, and both.
    let took = t.pool.add(
        &u,
        &t.offers(&[(-1, 0, 500 * D), (0, D, 50 * D), (1, 2 * D, 0)]),
    );
    assert_eq!(took, (3 * D, 550 * D));
    // Shares are the bin's worth in dollars at its own price.
    assert_eq!(t.bin(-1).shares, 500 * D);
    assert_eq!(t.bin(0).shares, 150 * D);
    assert_eq!(t.bin(1).shares, 200 * D + 2 * D / 10);
    assert_eq!(t.x.balance(&u), 97 * D);
    assert_eq!(t.y.balance(&u), 9_450 * D);
    t.check();
    let held = t.pool.position(&u);
    assert_eq!(held.len(), 3);
    assert_eq!(
        held.get(1).unwrap(),
        Held {
            id: 0,
            shares: 150 * D,
            x: D,
            y: 50 * D
        }
    );
}

#[test]
fn a_bin_with_liquidity_takes_more_only_in_its_own_mix() {
    let t = setup();
    let a = t.user(100 * D, 10_000 * D);
    let b = t.user(100 * D, 10_000 * D);
    t.pool
        .add(&a, &t.offers(&[(0, 2 * D, 100 * D), (1, 4 * D, 0)]));
    // The active bin holds 1 token for every 50 dollars. An offer of 1 token and 80 dollars is
    // taken as 1 and 50: the other 30 dollars are never moved.
    assert_eq!(t.pool.add(&b, &t.offers(&[(0, D, 80 * D)])), (D, 50 * D));
    assert_eq!(t.y.balance(&b), 9_950 * D);
    // Half of the first provider's shares: the same mix, half the size.
    assert_eq!(t.pool.position(&b).get(0).unwrap().shares, 150 * D);
    // One side only is no share of a bin that holds both.
    assert_eq!(
        t.pool.try_add(&b, &t.offers(&[(0, D, 0)])),
        err(Error::TooSmall)
    );
    // A bin above holds only the token: dollars offered there are left with their owner.
    assert_eq!(t.pool.add(&b, &t.offers(&[(1, 2 * D, 7 * D)])), (2 * D, 0));
    assert_eq!(t.y.balance(&b), 9_950 * D);
    t.check();
    // Putting in and taking out the same shares gives back no more than went in.
    let before = (t.x.balance(&b), t.y.balance(&b));
    let (px, py) = t.pool.add(&b, &t.offers(&[(0, 3 * D + 1, 150 * D + 7)]));
    let got = t.pool.position(&b).get(0).unwrap().shares - 150 * D;
    let (rx, ry) = t.pool.remove(&b, &t.takes(&[(0, got)]));
    assert!(rx <= px && ry <= py);
    assert!(t.x.balance(&b) <= before.0 && t.y.balance(&b) <= before.1);
    t.check();
}

#[test]
fn what_cannot_be_an_offer_or_a_withdrawal_is_refused() {
    let t = setup();
    let u = t.user(10_000 * D, 100_000 * D);
    let no = |list: &[(i32, i128, i128)], e: Error| {
        assert_eq!(t.pool.try_add(&u, &t.offers(list)), err(e));
    };
    no(&[], Error::InvalidAmount);
    no(&[(0, 0, 0)], Error::InvalidAmount);
    no(&[(0, -1, D)], Error::InvalidAmount);
    no(&[(0, D, -1)], Error::InvalidAmount);
    no(&[(MAX_ID + 1, D, 0)], Error::InvalidBin);
    no(&[(-MAX_ID - 1, 0, D)], Error::InvalidBin);
    let many: StdVec<(i32, i128, i128)> = (1..=MAX_BINS as i32 + 1).map(|i| (i, D, 0)).collect();
    no(&many, Error::InvalidAmount);
    // A position spreads over at most MAX_BINS bins.
    for from in [1, 65, 129, 193] {
        let part: StdVec<(i32, i128, i128)> = (from..from + 64).map(|i| (i, D, 0)).collect();
        t.pool.add(&u, &t.offers(&part));
    }
    assert_eq!(t.pool.position(&u).len(), MAX_POSITION);
    no(&[(-1, 0, D)], Error::TooManyBins);
    // More of a bin it is already in is still allowed.
    t.pool.add(&u, &t.offers(&[(1, D, 0)]));

    let out = |list: &[(i32, i128)], e: Error| {
        assert_eq!(t.pool.try_remove(&u, &t.takes(list)), err(e));
    };
    out(&[], Error::InvalidAmount);
    out(&[(1, 0)], Error::InvalidAmount);
    out(&[(1, i128::MAX)], Error::NotEnoughShares);
    out(&[(-5, 1)], Error::NotEnoughShares);
    out(&[(MAX_ID + 1, 1)], Error::InvalidBin);
    let many: StdVec<(i32, i128)> = (1..=MAX_BINS as i32 + 1).map(|i| (i, 1)).collect();
    out(&many, Error::InvalidAmount);

    assert_eq!(
        t.pool.try_bins(&0, &(MAX_VIEW as i32)),
        err(Error::InvalidAmount)
    );
    assert_eq!(t.pool.try_bins(&5, &4), err(Error::InvalidAmount));
    assert_eq!(t.pool.try_bins(&0, &(MAX_ID + 1)), err(Error::InvalidBin));
    assert_eq!(t.pool.bins(&-100, &99).len(), MAX_VIEW);
}

#[test]
fn a_buy_takes_the_token_at_the_bin_s_price_and_the_fee_stays_in_the_bin() {
    let t = setup();
    t.feed.set(&feed_price(10_000));
    let lp = t.user(100 * D, 100_000 * D);
    t.pool.add(&lp, &t.offers(&[(0, 10 * D, 0)]));
    let u = t.user(0, 1_000 * D);
    // $100.10 at $100 with a 0.10% fee: 10 cents stay, $100 buys one token.
    let said = t.pool.quote(&true, &(100 * D + D / 10));
    let q = t.pool.swap(&u, &true, &(100 * D + D / 10), &0);
    assert_eq!(q, said);
    // 0.10% of the $100.10 that came in stays as the fee; the rest buys at $100.
    assert_eq!(q.fee, 1_001_000);
    assert_eq!(q.out, 9_999_990);
    assert!(q.anchored);
    assert_eq!(q.active, 0);
    assert_eq!(t.x.balance(&u), 9_999_990);
    assert_eq!(t.y.balance(&u), 1_000 * D - 100 * D - D / 10);
    // The bin gave one token and holds all the dollars that came in, fee included.
    assert_eq!(t.bin(0).x, 10 * D - 9_999_990);
    assert_eq!(t.bin(0).y, 100 * D + D / 10);
    t.check();
    // The provider takes out more than the 10 tokens' worth it put in.
    let (x, y) = t.pool.remove(&lp, &t.takes(&[(0, 1_000 * D)]));
    assert!(x * 100 + y > 1_000 * D + 1_000_000);
    assert_eq!(t.pool.position(&lp).len(), 0);
    t.check();
}

#[test]
fn a_trade_larger_than_a_bin_goes_on_in_the_next() {
    let t = setup();
    t.feed.set(&feed_price(10_000));
    let lp = t.user(100 * D, 100_000 * D);
    t.pool.add(
        &lp,
        &t.offers(&[
            (-2, 0, 100 * D),
            (-1, 0, 100 * D),
            (0, D, 100 * D),
            (1, D, 0),
            (2, D, 0),
        ]),
    );
    let u = t.user(10 * D, 10_000 * D);
    // Two and a half tokens: bins 0 and 1 are emptied, bin 2 is left with half.
    let q = t.pool.swap(&u, &true, &(251 * D), &0);
    assert_eq!(q.active, 2);
    assert!(q.out > 2 * D + 4 * D / 10 && q.out < 2 * D + 6 * D / 10);
    assert_eq!(t.bin(0).x, 0);
    assert_eq!(t.bin(1).x, 0);
    assert!(t.bin(2).x > 0 && t.bin(2).y > 0);
    assert_eq!(t.pool.info().active, 2);
    t.check();
    // A sell walks back down through the dollars the buy left behind.
    let q = t.pool.swap(&u, &false, &(4 * D), &0);
    assert!(q.active < 0);
    assert!(q.out > 399 * D && q.out < 401 * D);
    t.check();
    // Exactly emptying a bin leaves the pointer on the next one, and both sides still trade.
    let t = setup();
    let lp = t.user(100 * D, 100_000 * D);
    t.pool.add(&lp, &t.offers(&[(0, D, 100 * D), (1, D, 0)]));
    let u = t.user(10 * D, 10_000 * D);
    let first = 100 * D * 1_000 / 997 + 1; // the closed fee is 0.30%
    let q = t.pool.swap(&u, &true, &first, &0);
    assert_eq!((q.out, q.active), (D, 1));
    assert!(!q.anchored);
    t.check();
    assert_eq!(t.pool.swap(&u, &false, &D, &0).active, 0);
    t.check();
}

#[test]
fn a_trade_that_cannot_be_filled_fails_whole() {
    let t = setup();
    let u = t.user(100 * D, 10_000 * D);
    // Nothing in the pool.
    assert_eq!(t.pool.try_swap(&u, &true, &D, &0), err(Error::NoLiquidity));
    assert_eq!(t.pool.try_quote(&false, &D), err(Error::NoLiquidity));
    assert_eq!(
        t.pool.try_swap(&u, &true, &0, &0),
        err(Error::InvalidAmount)
    );
    let lp = t.user(100 * D, 100_000 * D);
    t.pool.add(&lp, &t.offers(&[(0, D, 100 * D)]));
    // More than the pool has.
    assert_eq!(
        t.pool.try_swap(&u, &true, &(500 * D), &0),
        err(Error::NoLiquidity)
    );
    // Less back than the caller's minimum.
    assert_eq!(
        t.pool.try_swap(&u, &true, &(50 * D), &(D / 2)),
        err(Error::Slippage)
    );
    // So little that nothing would come back.
    assert_eq!(t.pool.try_swap(&u, &true, &1, &0), err(Error::Slippage));
    // Liquidity further away than one trade may walk.
    t.pool.add(&lp, &t.offers(&[(MAX_BINS as i32 + 5, D, 0)]));
    assert_eq!(
        t.pool.try_swap(&u, &true, &(150 * D), &0),
        err(Error::NoLiquidity)
    );
    assert_eq!(t.x.balance(&u), 100 * D);
    assert_eq!(t.y.balance(&u), 10_000 * D);
    t.check();
    // At the top of the range the walk ends: there is no bin above to go on in.
    let t = setup();
    let lp = t.user(100 * D, 100_000 * D);
    let pool = BinPoolClient::new(&t.env, &t.env.register(BinPool, (t.cfg.clone(), MAX_ID)));
    pool.add(&lp, &t.offers(&[(MAX_ID, D, 0)]));
    assert_eq!(
        pool.try_quote(&true, &(10_000 * D)),
        err(Error::NoLiquidity)
    );
    assert_eq!(pool.swap(&lp, &true, &(200 * D), &0).active, MAX_ID);
}

#[test]
fn no_trade_executes_far_on_the_wrong_side_of_the_feed_s_price() {
    let t = setup();
    let lp = t.user(1_000 * D, 1_000_000 * D);
    let mut asks = StdVec::new();
    let mut bids = StdVec::new();
    for i in 1..=40 {
        asks.push((i, D, 0));
        bids.push((-i, 0, 100 * D));
    }
    t.pool.add(&lp, &t.offers(&asks));
    t.pool.add(&lp, &t.offers(&bids));
    assert_eq!(t.pool.position(&lp).len(), 80);
    let u = t.user(1_000 * D, 1_000_000 * D);
    // The feed says $100. The band is 2%: bins 1 to 19 are within it, bin 20 (1.001^20 = 1.0202) is not.
    t.feed.set(&feed_price(10_000));
    assert_eq!(t.pool.quote(&true, &(1_900 * D)).active, 19);
    assert_eq!(
        t.pool.try_swap(&u, &true, &(2_100 * D), &0),
        err(Error::OutsideBand)
    );
    // The same downward: a sale more than 2% under the feed's price is refused.
    assert!(t.pool.quote(&false, &(19 * D)).active >= -20);
    assert_eq!(
        t.pool.try_swap(&u, &false, &(22 * D), &0),
        err(Error::OutsideBand)
    );
    // With no price from the feed there is no band, and the fee is the closed one.
    t.feed.set(&0);
    let q = t.pool.swap(&u, &true, &(2_100 * D), &0);
    assert!(!q.anchored);
    assert!(q.active >= 20);
    assert!(q.fee > 2_100 * D * 29 / 10_000 && q.fee < 2_100 * D * 31 / 10_000);
    t.check();
    // A feed that fails is a feed with no price.
    t.feed.set(&-1);
    assert!(!t.pool.quote(&false, &D).anchored);
    assert_eq!(t.pool.info().feed_price, 0);
}

#[test]
fn most_of_a_gap_stays_with_the_providers() {
    let t = setup();
    let lp = t.user(1_000 * D, 1_000_000 * D);
    // Liquidity quoted round $100, as it was left on Friday.
    t.pool.add(&lp, &t.offers(&[(0, 10 * D, 0)]));
    t.feed.set(&feed_price(10_000));
    let fair = t.pool.quote(&true, &(100 * D));
    assert_eq!(fair.fee, 100 * D / 1_000);
    // Monday: the feed says $105. Buying at $100 is $5 a token of someone else's money. The pool
    // lets the trade happen, and keeps 80% of that difference in the bin: 0.10% + 0.8 x 4.76%.
    t.feed.set(&feed_price(10_500));
    assert_eq!(t.pool.info().feed_price, 105 * SCALE);
    let gap = t.pool.quote(&true, &(100 * D));
    assert!(gap.anchored);
    assert_eq!(gap.fee, 100 * D * 39_095 / 1_000_000);
    assert!(gap.out < fair.out);
    // The buyer still pays less than the feed's price, so the pool's price does come back.
    assert!(100 * D * D / gap.out < 105 * D);
    // The other way round: the feed says $96 and the pool still bids $100.
    let t = setup();
    let lp = t.user(1_000 * D, 1_000_000 * D);
    t.pool.add(&lp, &t.offers(&[(0, 0, 1_000 * D)]));
    t.feed.set(&feed_price(9_600));
    let q = t.pool.quote(&false, &D);
    // 0.10% + 0.8 x (4 / 96), in parts per million, each step rounded down
    assert_eq!(q.fee, D * 34_332 / 1_000_000);
    // A capture of everything cannot take more than half of what comes in.
    let mut cfg = t.cfg.clone();
    cfg.capture_bps = 10_000;
    cfg.band_bps = 9_999;
    let pool = BinPoolClient::new(&t.env, &t.env.register(BinPool, (cfg, 0i32)));
    pool.add(&lp, &t.offers(&[(0, 0, 1_000 * D)]));
    t.feed.set(&feed_price(100));
    assert_eq!(pool.quote(&false, &D).fee, D / 2);
}

/// A small generator, so that a failing run can be repeated.
struct Rng(u64);
impl Rng {
    fn next(&mut self, below: u64) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (self.0 >> 33) % below
    }
}

/// A feed with no price is the closed market's ordinary state. While the market is open it is
/// the guard refusing, the feed failing, or someone keeping the feed from asking: no trade.
#[test]
fn no_price_is_a_cheaper_trade_only_while_the_market_is_closed() {
    let t = setup();
    let lp = t.user(1_000 * D, 1_000_000 * D);
    t.pool.add(&lp, &t.offers(&[(0, 10 * D, 1_000 * D)]));
    let u = t.user(100 * D, 10_000 * D);
    // Closed, no price: the pool trades, at the closed fee.
    let q = t.pool.quote(&true, &(100 * D));
    assert!(!q.anchored);
    assert_eq!(q.fee, 100 * D * 30 / 10_000);
    // Open, no price: nothing to trade against, either way.
    t.clock.set(&OPEN);
    assert_eq!(t.pool.try_quote(&true, &(100 * D)), err(Error::NoPrice));
    assert_eq!(
        t.pool.try_swap(&u, &true, &(100 * D), &0),
        err(Error::NoPrice)
    );
    assert_eq!(t.pool.try_swap(&u, &false, &D, &0), err(Error::NoPrice));
    // Open, and the feed fails: the same.
    t.feed.set(&-1);
    assert_eq!(
        t.pool.try_swap(&u, &true, &(100 * D), &0),
        err(Error::NoPrice)
    );
    // Open, with a price: the ordinary fee, measured against it.
    t.feed.set(&feed_price(10_000));
    let q = t.pool.swap(&u, &true, &(100 * D), &0);
    assert!(q.anchored);
    assert_eq!(q.fee, 100 * D * 10 / 10_000);
    // A clock that cannot be asked fails the trade that needs it; with a price it is not asked.
    t.clock.set(&BROKEN);
    t.pool.swap(&u, &true, &(100 * D), &0);
    t.feed.set(&0);
    assert!(t.pool.try_swap(&u, &true, &(100 * D), &0).is_err());
    // Providers come and go whatever the feed and the clock say.
    t.pool.remove(&lp, &t.takes(&[(0, 1)]));
    t.check();
}

/// A feed's number that is not positive, or too large to be a price, is no price. It is never an
/// overflow, and the pool's own readings go on.
#[test]
fn a_number_that_cannot_be_a_price_is_no_price() {
    let t = setup();
    let lp = t.user(1_000 * D, 1_000_000 * D);
    t.pool.add(&lp, &t.offers(&[(0, 10 * D, 1_000 * D)]));
    for absurd in [
        i128::MAX,
        i128::MAX / 1_000,
        2_000_000_000_000 * 100_000_000,
    ] {
        t.feed.set(&absurd);
        assert_eq!(t.pool.info().feed_price, 0);
        t.clock.set(&CLOSED);
        assert!(!t.pool.quote(&true, &(100 * D)).anchored);
        t.clock.set(&OPEN);
        assert_eq!(t.pool.try_quote(&true, &(100 * D)), err(Error::NoPrice));
    }
    // The largest number that is one: a trillion dollars a token.
    t.feed.set(&(1_000_000_000_000 * 100_000_000));
    assert_eq!(t.pool.info().feed_price, MAX_FEED_PRICE);
    // Buying at $100 with the feed that far above is all on the trader's side: the fee's cap.
    assert_eq!(t.pool.quote(&true, &(100 * D)).fee, 100 * D / 2);
}

/// A contract that only passes a trade on: the next one in a chain, and the last one trades.
#[contract]
pub struct Hop;

#[contractimpl]
impl Hop {
    pub fn __constructor(env: Env, next: Option<Address>) {
        env.storage().instance().set(&0u32, &next);
    }
    pub fn go(env: Env, pool: Address, buy: bool, amount: i128) -> Quote {
        let next: Option<Address> = env.storage().instance().get(&0u32).unwrap();
        if let Some(next) = next {
            return HopClient::new(&env, &next).go(&pool, &buy, &amount);
        }
        let me = env.current_contract_address();
        BinPoolClient::new(&env, &pool).swap(&me, &buy, &amount, &0)
    }
}

/// A feed that asks another contract for its price and, like NavFeed, answers "none" when that
/// call fails.
#[contract]
pub struct DeepFeed;

#[contractimpl]
impl DeepFeed {
    pub fn __constructor(env: Env, inner: Address) {
        env.storage().instance().set(&0u32, &inner);
    }
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let inner: Address = env.storage().instance().get(&0u32).unwrap();
        match MockFeedClient::new(&env, &inner).try_lastprice(&asset) {
            Ok(Ok(p)) => p,
            _ => None,
        }
    }
    pub fn decimals(_env: Env) -> u32 {
        8
    }
}

/// Soroban's call stack has a limit. A trade wrapped in enough contracts still reaches the pool
/// and the feed, but the feed can no longer reach what it asks, and answers "none". That must not
/// buy the cheap mode: with the market open it is no trade, and the same trade made directly pays
/// the gap's share.
#[test]
fn a_trade_cannot_be_wrapped_until_the_feed_goes_blind() {
    // A hundred contracts deep is a hundred host frames on the test's own stack: give it room.
    std::thread::Builder::new()
        .stack_size(1 << 30)
        .spawn(deep_chains)
        .unwrap()
        .join()
        .unwrap();
}

fn deep_chains() {
    let env = Env::default();
    env.mock_all_auths_allowing_non_root_auth();
    env.cost_estimate().budget().reset_unlimited();
    let (mut cfg, inner) = config(&env);
    cfg.feed = env.register(DeepFeed, (inner.address.clone(),));
    let pool = BinPoolClient::new(&env, &env.register(BinPool, (cfg.clone(), 0i32)));
    let clock = MockClockClient::new(&env, &cfg.clock);
    let mint = |to: &Address, x: i128, y: i128| {
        token::StellarAssetClient::new(&env, &cfg.token_x).mint(to, &x);
        token::StellarAssetClient::new(&env, &cfg.token_y).mint(to, &y);
    };
    let lp = Address::generate(&env);
    mint(&lp, 1_000 * D, 0);
    let mut asks = Vec::new(&env);
    for id in 1..=5 {
        asks.push_back(Offer {
            id,
            x: 10 * D,
            y: 0,
        });
    }
    pool.add(&lp, &asks);
    // Monday: the feed says $105, the pool still asks $100.
    inner.set(&feed_price(10_500));
    clock.set(&OPEN);
    let direct = pool.quote(&true, &(500 * D));
    assert!(direct.anchored && direct.fee > 15 * D);

    // The same buy through chains of wrappers, each one deeper than the last.
    let chain = |hops: u32| {
        let last = env.register(Hop, (None::<Address>,));
        mint(&last, 0, 500 * D);
        let mut first = last.clone();
        for _ in 1..hops {
            first = env.register(Hop, (Some(first.clone()),));
        }
        HopClient::new(&env, &first).try_go(&pool.address, &true, &(500 * D))
    };
    let (mut seen, mut refused) = (0, 0);
    for hops in [1u32, 40, 90, 94, 95, 96, 97, 98, 99, 100, 110] {
        match chain(hops) {
            // The feed saw its source: the trade paid the gap's share, like the direct one.
            Ok(Ok(q)) => {
                assert!(q.anchored && q.fee > 15 * D, "{hops} wrappers: {q:?}");
                seen += 1;
            }
            // The feed could not ask its source, and the pool refused the trade by name.
            Err(Ok(e)) if e == soroban_sdk::Error::from_contract_error(Error::NoPrice as u32) => {
                refused += 1
            }
            // Too deep for the trade itself.
            _ => {}
        }
    }
    // The shallow chains traded against the feed's price, and some depth did blind the feed: there
    // the trade was refused, never made at the closed fee.
    assert!(seen > 0 && refused > 0, "{seen} traded, {refused} refused");
    std::println!("deep chains: {seen} traded against the price, {refused} refused for no price");
    // With the market closed the feed has no price anyway, and the pool says so itself.
    clock.set(&CLOSED);
    inner.set(&0);
    assert!(!pool.quote(&true, &(500 * D)).anchored);
}

/// A bin whose one share has grown dear takes no small deposit. That offer is left out, and the
/// rest of the call goes through.
#[test]
fn an_offer_too_small_for_its_bin_does_not_hold_up_the_others() {
    let t = setup();
    let first = t.user(100 * D, 100_000 * D);
    // One unit of the token in bin 1 is one share; fees from trades then make that share dear.
    t.pool.add(&first, &t.offers(&[(1, 1, 0)]));
    assert_eq!(t.bin(1).shares, 100);
    t.pool.remove(&first, &t.takes(&[(1, 99)]));
    assert_eq!(t.bin(1).shares, 1);
    // Whoever owns that share trades against it: buying all the bin's tokens while the feed is far
    // above (half of what comes in is the fee, and stays), then selling into it with no feed.
    let trader = t.user(100 * D, 100_000 * D);
    let up = |a: i128, b: i128, c: i128| (a * b + c - 1) / c;
    for _ in 0..14 {
        t.feed.set(&feed_price(100_000));
        let b = t.bin(1);
        t.pool
            .swap(&trader, &true, &(2 * up(b.x, b.price, SCALE)), &0);
        t.feed.set(&0);
        let b = t.bin(1);
        let net = up(b.y, SCALE, b.price);
        t.pool.swap(&trader, &false, &up(net, PPM, PPM - 3_000), &0);
    }
    let dear = t.bin(1);
    assert_eq!((dear.shares, dear.y), (1, 0));
    // One share was a hundredth of a cent of a cent; now it is over a cent.
    assert!(dear.x * 100 > 100_000, "{dear:?}");
    // Another provider lays out three bins. Half the dear bin's content is less than its one share.
    let lp = t.user(100 * D, 100_000 * D);
    let small = (1, dear.x / 2, 0);
    let before = (t.x.balance(&lp), t.y.balance(&lp));
    let (in_x, in_y) = t.pool.add(&lp, &t.offers(&[small, (2, D, 0), (3, D, 0)]));
    // The two ordinary bins took theirs; the dear one took nothing, and nothing was moved for it.
    assert_eq!((in_x, in_y), (2 * D, 0));
    assert_eq!(
        (t.x.balance(&lp), t.y.balance(&lp)),
        (before.0 - 2 * D, before.1)
    );
    assert_eq!(t.pool.position(&lp).len(), 2);
    assert_eq!(t.bin(1).shares, 1);
    // Alone, the small offer is still refused: nothing of the call was a share of a bin.
    assert_eq!(
        t.pool.try_add(&lp, &t.offers(&[small])),
        err(Error::TooSmall)
    );
    t.check();
}

#[test]
fn whatever_is_done_the_books_match_the_balances_and_everyone_can_leave() {
    for seed in 1..=6u64 {
        let t = setup();
        let mut rng = Rng(seed);
        let users: StdVec<Address> = (0..4).map(|_| t.user(10_000 * D, 1_000_000 * D)).collect();
        // The first provider lays out a book round the price.
        let mut first = StdVec::new();
        for i in 1..=30 {
            first.push((i, 3 * D, 0));
            first.push((-i, 0, 300 * D));
        }
        t.pool.add(&users[0], &t.offers(&first[..40]));
        t.pool.add(&users[0], &t.offers(&[(0, 2 * D, 150 * D)]));
        for step in 0..160 {
            let u = &users[rng.next(4) as usize];
            match rng.next(10) {
                // the feed moves, goes away or fails
                0 => t.feed.set(&match rng.next(4) {
                    0 => 0,
                    1 => -1,
                    _ => feed_price(9_800 + rng.next(400) as i128),
                }),
                // a provider adds round the active bin, in whatever the bins take
                1 | 2 => {
                    let act = t.pool.info().active;
                    let id = act + rng.next(21) as i32 - 10;
                    let amount = (1 + rng.next(50) as i128) * D / 10;
                    let b = t.bin(id);
                    let offer = if b.shares > 0 {
                        (
                            id,
                            if b.x > 0 { amount } else { 0 },
                            if b.y > 0 { amount * 100 } else { 0 },
                        )
                    } else if id > act {
                        (id, amount, 0)
                    } else {
                        (id, 0, amount * 100)
                    };
                    let _ = t.pool.try_add(u, &t.offers(&[offer]));
                }
                // a provider takes part of one bin out
                3 => {
                    let held = t.pool.position(u);
                    if !held.is_empty() {
                        let h = held.get(rng.next(held.len() as u64) as u32).unwrap();
                        let part = 1 + rng.next(h.shares as u64) as i128;
                        t.pool.remove(u, &t.takes(&[(h.id, part)]));
                    }
                }
                // a trade, either way, of any size; one that cannot be filled changes nothing
                _ => {
                    let buy = rng.next(2) == 0;
                    let amount = (1 + rng.next(400) as i128) * if buy { D } else { D / 100 };
                    let before = (t.x.balance(u), t.y.balance(u));
                    match t.pool.try_swap(u, &buy, &amount, &0) {
                        Ok(Ok(q)) => {
                            assert!(q.out > 0 && q.fee > 0, "seed {seed} step {step}");
                            // The trader never gets more than the bins' prices allow.
                            let (dx, dy) = (t.x.balance(u) - before.0, t.y.balance(u) - before.1);
                            assert_eq!(if buy { (dx, -dy) } else { (dy, -dx) }, (q.out, amount));
                        }
                        _ => assert_eq!((t.x.balance(u), t.y.balance(u)), before),
                    }
                }
            }
            t.check();
        }
        // Everyone leaves. What is left is dust from rounding, never a debt.
        for u in &users {
            let held = t.pool.position(u);
            if held.is_empty() {
                continue;
            }
            let all: StdVec<(i32, i128)> = held.iter().map(|h| (h.id, h.shares)).collect();
            t.pool.remove(u, &t.takes(&all));
            assert_eq!(t.pool.position(u).len(), 0);
        }
        let info = t.pool.info();
        assert!(info.x >= 0 && info.y >= 0);
        assert!(
            info.x < 10_000 && info.y < 10_000,
            "seed {seed}: {} {}",
            info.x,
            info.y
        );
        for b in t.pool.bins(&-90, &90).iter() {
            assert_eq!(b.shares, 0);
        }
        t.check();
    }
}

#[test]
fn a_round_trip_through_the_pool_never_pays() {
    for seed in 1..=4u64 {
        let t = setup();
        let mut rng = Rng(seed * 77);
        let lp = t.user(10_000 * D, 1_000_000 * D);
        let mut book = StdVec::new();
        for i in 1..=30 {
            book.push((i, 3 * D, 0));
            book.push((-i, 0, 300 * D));
        }
        t.pool.add(&lp, &t.offers(&book));
        let u = t.user(1_000 * D, 100_000 * D);
        for _ in 0..40 {
            let worth = |t: &T| t.x.balance(&u) * 100 + t.y.balance(&u);
            let before = worth(&t);
            let dollars = (1 + rng.next(900) as i128) * D;
            if let Ok(Ok(q)) = t.pool.try_swap(&u, &true, &dollars, &0) {
                t.pool.swap(&u, &false, &q.out, &0);
                assert!(t.y.balance(&u) < 100_000 * D);
            }
            // Buying and selling back leaves fewer dollars, at any price the token is counted at.
            assert!(worth(&t) <= before);
        }
        assert_eq!(t.x.balance(&u), 1_000 * D);
        t.check();
    }
}
