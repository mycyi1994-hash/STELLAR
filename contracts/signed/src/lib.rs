//! SignedFeed: Chainlink stock prices on Soroban, each accepted only with the signatures of the
//! Chainlink nodes that reported it.
//!
//! On Base and Arbitrum a Chainlink price is not one party's word. Ten nodes each observe the price,
//! at least four of them sign the report that carries all their observations, and the report with its
//! signatures sits in the calldata of the transaction that updated the feed. This contract takes that
//! same calldata, recovers the signers with Soroban's own `secp256k1_recover`, and stores the median
//! only if enough of the feed's own nodes signed it. A price nobody signed cannot get in: not from
//! whoever posts it, not from whoever deployed this contract.
//!
//! - **Anyone may post** (`post`). Signatures are the only permission. A report that is not newer than
//!   the stored one is ignored, so two posters never block each other.
//! - **Which feed a report is for** is in the signed bytes. The report context starts with the feed's
//!   config digest, a hash over its chain, its contract address and its node list, so a report for one
//!   stock, or for another chain, is refused for every other.
//! - **Whether a price is still the newest** is the one thing signatures cannot show: Chainlink posts
//!   on a move of about half a percent, so the newest price can be hours old. A report proves its
//!   price was current when the nodes signed it, and `checked_at` starts there. From then on a
//!   `watcher` says the round is still the newest (`confirm`). A watcher that lies can only keep an
//!   older genuine price looking current, and only until anyone posts the newer report.
//! - **There is no admin.** The one thing that can change is a feed's node list, because Chainlink
//!   sometimes replaces its nodes. The nodes hand over themselves (`replace_nodes`): the digest in a
//!   report is a hash over the feed's new configuration, so if enough of the *present* nodes signed a
//!   report under a new digest, and the configuration given hashes to that digest and is for the same
//!   contract, the new list is the one those nodes serve. Anyone may show it, and it counts at once.
//! - **If they cannot**, a watcher announces the new nodes (`propose`). That is so when Chainlink moves a
//!   feed to another contract, because nothing the nodes sign says which stock the new one is for, and
//!   when too few of the present nodes stay, or a report now needs fewer signatures than before. The
//!   announced nodes count from their first report made at least `NODES_DELAY` later, in the open the
//!   whole time. Two things call an announcement off. Any watcher can (`withdraw`). And so do the
//!   present nodes, by signing anything after it was made: whoever posts such a report, and anyone
//!   may, ends the announcement. So watchers can name nodes only for a feed whose own nodes have
//!   signed nothing for a week, or whose reports nobody in the world posted in that week. The cost: a
//!   feed Chainlink moves has no price here for a week after its last report at the old contract, and
//!   one stolen watcher key can stop a true list. Neither gives a wrong price. And whoever holds
//!   enough of a feed's node keys holds that feed for good: they can sign any price for it, which only
//!   a second source can stop, and call off every announcement. That is as true of keys Chainlink has
//!   retired as of stolen ones. Such a feed is taken back by a new deployment, not here.
//!
//! `moved_at` is a time after which some price this feed carries is known to have changed. A fresh
//! report alone does not show that the market is trading: 24 hours after a stock's last round,
//! Chainlink makes another whether the exchange is open or not. On Arbitrum that daily renewal often
//! brings a price a few hundredths of a percent off, the closing price instead of the last step before
//! it. So a change that comes 24 hours after the round before it is not counted as a move. (On Base
//! nothing is renewed while the market is shut, and the first change after a weekend, days after the
//! last round, does count.) A change that counts happened somewhere between the last moment the old
//! price was known to be the newest and the new report. The feed takes the earlier of the two: a
//! report nobody posted yesterday must not look like a move today.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Bytes, BytesN, Env, String, Symbol, TryFromVal, Val, Vec,
};

pub const DECIMALS: u32 = 8;
/// The highest price a report may carry: one billion dollars a share, with `DECIMALS`.
pub const MAX_PRICE: i128 = 100_000_000_000_000_000;
/// Seconds between the announcement of a new node list and the first report it can sign: a week, so
/// that no weekend or holiday hides one.
pub const NODES_DELAY: u64 = 7 * 86_400;
/// Chainlink's off-chain reporting protocol allows at most this many nodes.
pub const MAX_NODES: u32 = 31;
/// Chainlink renews a price this many seconds after its last round, a few minutes late at most. A
/// changed price that comes within `RENEWAL_MARGIN` of it does not show that the market trades.
pub const RENEWAL: u64 = 24 * 3_600;
pub const RENEWAL_MARGIN: u64 = 1_800;
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidConfig = 1,
    /// A stock this feed does not carry, or has no price for yet.
    UnknownAsset = 2,
    /// The report was made for another feed, or by a node list this feed does not use.
    WrongFeed = 3,
    /// A signature by a key that is not one of the feed's nodes: a forged or altered report.
    NotANode = 4,
    /// Fewer different nodes signed than the feed needs.
    TooFewNodes = 5,
    /// Bytes that are not a Chainlink report.
    Malformed = 6,
    /// A price that is not positive, or above `MAX_PRICE`.
    BadPrice = 7,
    /// A report signed later than this ledger's time.
    FromTheFuture = 8,
    /// Only a watcher may do this.
    NotWatcher = 9,
    /// A node list is already announced for this stock: withdraw it first.
    AlreadyProposed = 10,
    /// No node list is announced for this stock.
    NotProposed = 11,
    /// The configuration given is not a later one of this stock's own contract.
    NotItsConfig = 12,
}

/// The Chainlink nodes of one feed.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Nodes {
    /// The chain id of the feed's own chain, 8453 for Base and 42161 for Arbitrum.
    pub chain: u64,
    /// The feed's contract there, where anyone can compare the fields below.
    pub aggregator: BytesN<20>,
    /// How many configurations that contract has had, this one included.
    pub count: u64,
    /// `latestConfigDetails().configDigest` of that contract.
    pub digest: BytesN<32>,
    /// The address of each node's signing key.
    pub signers: Vec<BytesN<20>>,
    /// Signatures a report needs. Chainlink's own contract requires `f + 1`.
    pub need: u32,
}

/// One stock and the nodes that sign its price.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Feed {
    pub asset: Symbol,
    pub nodes: Nodes,
}

/// A node list announced for later.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proposal {
    pub nodes: Nodes,
    /// The ledger time from which it counts.
    pub from: u64,
}

/// A Chainlink report as its `transmit` transaction carried it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Report {
    pub asset: Symbol,
    /// `reportContext`: config digest, epoch and round, extra hash.
    pub context: BytesN<96>,
    /// `report`: observation time, observers, observations.
    pub report: Bytes,
    /// `r`, `s` and the recovery id (0 or 1) of each signature.
    pub signatures: Vec<BytesN<65>>,
}

/// What a valid report says.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Answer {
    /// The median of the nodes' observations, 8 decimals.
    pub price: i128,
    /// When the nodes observed it, unix seconds.
    pub time: u64,
    /// Chainlink's epoch and round, as one number that only grows.
    pub round: u64,
    /// The lowest and highest price any node reported, for people to look at. The price is the
    /// median, so one node's nonsense changes nothing but these: a negative one reads 0 here.
    pub low: i128,
    pub high: i128,
    /// Bit `1 << i` for each node `i` of the list that signed.
    pub signed_by: u32,
}

/// The newest price of a stock.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    /// When the nodes observed it, unix seconds.
    pub source_time: u64,
    pub round: u128,
    /// The last time this price is known to have been the feed's newest: its own signing time, or
    /// the ledger time of a watcher's `confirm`.
    pub checked_at: u64,
}

/// A watcher's word that this is a stock's newest round.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Newest {
    pub asset: Symbol,
    pub price: i128,
    pub source_time: u64,
}

/// SEP-40 asset identifier. Only `Other` (a ticker) is used here.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
enum Key {
    Source,
    Assets,
    Watchers,
    MovedAt,
    Nodes(Symbol),
    Next(Symbol),
    Quote(Symbol),
}

#[contractevent(topics = ["price"], data_format = "vec")]
pub struct Priced {
    #[topic]
    pub asset: Symbol,
    pub price: i128,
    pub source_time: u64,
    pub round: u64,
    pub signed_by: u32,
}

/// New nodes are announced for a stock, counting from `from`.
#[contractevent(topics = ["nodes_next"], data_format = "vec")]
pub struct NodesProposed {
    #[topic]
    pub asset: Symbol,
    pub digest: BytesN<32>,
    pub from: u64,
}

/// An announcement is off: a watcher withdrew it, or the present nodes signed after it.
#[contractevent(topics = ["nodes_off"], data_format = "single-value")]
pub struct NodesWithdrawn {
    #[topic]
    pub asset: Symbol,
    pub digest: BytesN<32>,
}

/// New nodes replaced the old ones: handed over by them, or announced and now signing.
#[contractevent(topics = ["nodes"], data_format = "single-value")]
pub struct NodesChanged {
    #[topic]
    pub asset: Symbol,
    pub digest: BytesN<32>,
}

fn setting<V: TryFromVal<Env, Val>>(env: &Env, key: &Key) -> V {
    env.storage()
        .instance()
        .get(key)
        .unwrap_or_else(|| panic_with_error!(env, Error::InvalidConfig))
}

fn stored<V: TryFromVal<Env, Val>>(env: &Env, key: &Key) -> Option<V> {
    env.storage().persistent().get(key)
}

fn keep(env: &Env, key: &Key) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

fn valid(n: &Nodes) -> bool {
    let distinct = n
        .signers
        .iter()
        .enumerate()
        .all(|(i, s)| n.signers.first_index_of(&s) == Some(i as u32));
    distinct && n.signers.len() <= MAX_NODES && n.need > 0 && n.need <= n.signers.len()
}

// ---- reading the report ---------------------------------------------------------------------

/// The 32-byte big-endian word at byte `at`, if it fits a positive i128.
fn word(b: &Bytes, at: u32) -> Option<i128> {
    let end = at.checked_add(32).filter(|e| *e <= b.len())?;
    let mut w = [0u8; 32];
    b.slice(at..end).copy_into_slice(&mut w);
    let (high, low) = w.split_at(16);
    if high.iter().any(|x| *x != 0) {
        return None;
    }
    let mut x = [0u8; 16];
    x.copy_from_slice(low);
    Some(i128::from_be_bytes(x)).filter(|v| *v >= 0)
}

/// A report is `abi.encode(uint32 time, bytes32 observers, int192[] observations, int192 fee)`:
/// four head words, the number of observations, then the observations, lowest first. Chainlink's
/// contract takes `observations[length / 2]` as the answer, and so does this. It also wants more than
/// `2 * f` observations (`need` is `f + 1`), so that `f` nodes together cannot choose the median.
fn answer(report: &Bytes, context: &Bytes, need: u32) -> Option<(i128, u64, u64, i128, i128)> {
    const FIRST: u32 = 5 * 32;
    let time = u64::try_from(word(report, 0)?).ok()?;
    if word(report, 64)? != 128 {
        return None;
    }
    let n = u32::try_from(word(report, 128)?).ok()?;
    let enough = need.checked_mul(2)?.checked_sub(1)?;
    if n < enough || n > MAX_NODES || report.len() != FIRST.checked_add(n.checked_mul(32)?)? {
        return None;
    }
    let nth = |i: u32| word(report, FIRST.checked_add(i.checked_mul(32)?)?);
    let round = u64::try_from(word(context, 32)?).ok()?;
    let (low, high) = (
        nth(0).unwrap_or(0),
        nth(n.checked_sub(1)?).unwrap_or(i128::MAX),
    );
    Some((nth(n >> 1)?, time, round, low, high))
}

/// The nodes a Chainlink contract's configuration names. `config` is what its digest is a hash of:
/// `abi.encode(uint256 chain, address contract, uint64 count, address[] signers, address[]
/// transmitters, uint8 f, bytes, uint64, bytes)`. The digest is that hash with its first two bytes
/// replaced by the version, 1.
fn configured(env: &Env, config: &Bytes) -> Option<Nodes> {
    let small = |at: u32| u64::try_from(word(config, at)?).ok();
    let address = |at: u32| -> Option<BytesN<20>> {
        let end = at.checked_add(32).filter(|e| *e <= config.len())?;
        let mut a = [0u8; 20];
        config
            .slice(at.checked_add(12)?..end)
            .copy_into_slice(&mut a);
        Some(BytesN::from_array(env, &a))
    };
    let list = u32::try_from(small(3 * 32)?).ok()?;
    let n = u32::try_from(small(list)?).ok()?;
    if n > MAX_NODES {
        return None;
    }
    let mut signers = Vec::new(env);
    for i in 1..=n {
        signers.push_back(address(list.checked_add(i.checked_mul(32)?)?)?);
    }
    let mut digest = env.crypto().keccak256(config).to_array();
    digest[0] = 0;
    digest[1] = 1;
    Some(Nodes {
        chain: small(0)?,
        aggregator: address(32)?,
        count: small(64)?,
        digest: BytesN::from_array(env, &digest),
        signers,
        need: u32::try_from(small(5 * 32)?).ok()?.checked_add(1)?,
    })
}

/// The bits of the nodes that signed `hash`, or why the signatures do not count.
fn signed_by(env: &Env, nodes: &Nodes, r: &Report, context: &Bytes) -> Result<u32, Error> {
    let mut signed: Bytes = env.crypto().keccak256(&r.report).to_bytes().into();
    signed.append(context);
    let hash = env.crypto().keccak256(&signed);
    let mut seen = 0u32;
    for s in r.signatures.iter() {
        let sig = s.to_array();
        let mut rs = [0u8; 64];
        rs.copy_from_slice(&sig[..64]);
        if sig[64] > 1 {
            return Err(Error::Malformed);
        }
        let key: Bytes = env
            .crypto()
            .secp256k1_recover(&hash, &BytesN::from_array(env, &rs), sig[64] as u32)
            .into();
        // An Ethereum address: the last 20 bytes of the hash of the key without its 0x04 prefix.
        let h = env.crypto().keccak256(&key.slice(1..65)).to_array();
        let mut address = [0u8; 20];
        address.copy_from_slice(&h[12..]);
        let bit = nodes
            .signers
            .first_index_of(BytesN::from_array(env, &address))
            .and_then(|i| 1u32.checked_shl(i))
            .ok_or(Error::NotANode)?;
        // The same node twice counts once.
        seen |= bit;
    }
    if seen.count_ones() < nodes.need {
        return Err(Error::TooFewNodes);
    }
    Ok(seen)
}

/// Check a report against the stock's nodes, or against announced ones whose time has come. The
/// flag says it was the latter.
fn check(env: &Env, r: &Report) -> Result<(Answer, bool), Error> {
    let nodes: Nodes = stored(env, &Key::Nodes(r.asset.clone())).ok_or(Error::UnknownAsset)?;
    let context: Bytes = r.context.clone().into();
    let digest = context.slice(0..32);
    let is = |n: &Nodes| digest == Bytes::from(n.digest.clone());
    let (nodes, since) = if is(&nodes) {
        (nodes, None)
    } else {
        let p: Proposal = stored(env, &Key::Next(r.asset.clone())).ok_or(Error::WrongFeed)?;
        if !is(&p.nodes) || env.ledger().timestamp() < p.from {
            return Err(Error::WrongFeed);
        }
        (p.nodes, Some(p.from))
    };
    let signed_by = signed_by(env, &nodes, r, &context)?;
    let (price, time, round, low, high) =
        answer(&r.report, &context, nodes.need).ok_or(Error::Malformed)?;
    if price <= 0 || price > MAX_PRICE {
        return Err(Error::BadPrice);
    }
    if time > env.ledger().timestamp() {
        return Err(Error::FromTheFuture);
    }
    // Reports made before that day are no sign that Chainlink still uses the announced nodes.
    if since.is_some_and(|from| time < from) {
        return Err(Error::WrongFeed);
    }
    let a = Answer {
        price,
        time,
        round,
        low,
        high,
        signed_by,
    };
    Ok((a, since.is_some()))
}

/// Store every report that is newer than what is stored. Returns how many were. The first one by
/// announced nodes also puts them in place of the present ones, newer or not. One the present nodes
/// made after an announcement calls that announcement off, newer or not.
fn take(env: &Env, reports: &Vec<Report>) -> u32 {
    let mut moved: u64 = setting(env, &Key::MovedAt);
    let (before, mut taken) = (moved, 0u32);
    for r in reports.iter() {
        let (a, next) = check(env, &r).unwrap_or_else(|e| panic_with_error!(env, e));
        let announced = Key::Next(r.asset.clone());
        if let Some(p) = stored::<Proposal>(env, &announced) {
            if next {
                // The announced nodes signed, and their time has come: from here on only they count,
                // even if this report is not the newest.
                let nodes = Key::Nodes(r.asset.clone());
                env.storage().persistent().set(&nodes, &p.nodes);
                env.storage().persistent().remove(&announced);
                keep(env, &nodes);
                env.events().publish_event(&NodesChanged {
                    asset: r.asset.clone(),
                    digest: p.nodes.digest,
                });
            } else if a.time > p.from.saturating_sub(NODES_DELAY) {
                // The present nodes signed after the announcement was made: they are still the
                // feed's, so it is off. Watchers cannot name nodes over a feed that is alive. A
                // report of the very second it was made in may be one stored before it.
                env.storage().persistent().remove(&announced);
                env.events().publish_event(&NodesWithdrawn {
                    asset: r.asset.clone(),
                    digest: p.nodes.digest,
                });
            }
        }
        let key = Key::Quote(r.asset.clone());
        let last: Option<Quote> = stored(env, &key);
        // Two rounds can carry one second. The higher one is then the newer.
        let age = (a.time, a.round as u128);
        if last
            .as_ref()
            .is_some_and(|q| age <= (q.source_time, q.round))
        {
            continue;
        }
        let trade = |q: &Quote| {
            let after = a.time.saturating_sub(q.source_time);
            q.price != a.price && after.abs_diff(RENEWAL) > RENEWAL_MARGIN
        };
        if let Some(q) = last.filter(trade) {
            moved = moved.max(q.checked_at.min(a.time));
        }
        env.storage().persistent().set(
            &key,
            &Quote {
                price: a.price,
                source_time: a.time,
                round: a.round as u128,
                checked_at: a.time,
            },
        );
        keep(env, &key);
        keep(env, &Key::Nodes(r.asset.clone()));
        env.events().publish_event(&Priced {
            asset: r.asset,
            price: a.price,
            source_time: a.time,
            round: a.round,
            signed_by: a.signed_by,
        });
        taken = taken.saturating_add(1);
    }
    if moved != before {
        env.storage().instance().set(&Key::MovedAt, &moved);
    }
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    taken
}

/// Require that `who` is a watcher and authorized this call.
fn watcher(env: &Env, who: &Address) {
    who.require_auth();
    if !setting::<Vec<Address>>(env, &Key::Watchers).contains(who) {
        panic_with_error!(env, Error::NotWatcher);
    }
}

#[contract]
pub struct SignedFeed;

#[contractimpl]
impl SignedFeed {
    /// `source`: which feeds these are, for people and tools. `feeds`: each stock with its nodes.
    /// `watchers`: who may say that a stored round is still the newest, and announce node changes.
    pub fn __constructor(env: Env, source: String, feeds: Vec<Feed>, watchers: Vec<Address>) {
        if feeds.is_empty() || watchers.is_empty() {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let mut assets: Vec<Symbol> = Vec::new(&env);
        let mut digests: Vec<BytesN<32>> = Vec::new(&env);
        for f in feeds.iter() {
            // Two stocks with one digest would accept each other's reports.
            if !valid(&f.nodes) || assets.contains(&f.asset) || digests.contains(&f.nodes.digest) {
                panic_with_error!(&env, Error::InvalidConfig);
            }
            digests.push_back(f.nodes.digest.clone());
            let key = Key::Nodes(f.asset.clone());
            env.storage().persistent().set(&key, &f.nodes);
            keep(&env, &key);
            assets.push_back(f.asset);
        }
        let s = env.storage().instance();
        s.set(&Key::Source, &source);
        s.set(&Key::Assets, &assets);
        s.set(&Key::Watchers, &watchers);
        s.set(&Key::MovedAt, &0u64);
        s.extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// Post signed reports. Anyone may. Returns how many were newer than the stored prices; the rest
    /// change no price. One report that does not verify refuses the whole call. A report the stock's
    /// present nodes made after other nodes were announced for it calls the announcement off.
    pub fn post(env: Env, reports: Vec<Report>) -> u32 {
        take(&env, &reports)
    }

    /// Post signed reports, then record that the rounds in `newest` are still the feed's newest as
    /// of this ledger. Watchers only. An entry that is not the stored round changes nothing: the
    /// watcher's view is then behind, or its report is missing. Returns how many were confirmed.
    pub fn confirm(env: Env, by: Address, reports: Vec<Report>, newest: Vec<Newest>) -> u32 {
        watcher(&env, &by);
        take(&env, &reports);
        let mut confirmed = 0u32;
        for n in newest.iter() {
            let key = Key::Quote(n.asset.clone());
            let Some(q) = stored::<Quote>(&env, &key) else {
                continue;
            };
            if q.price == n.price && q.source_time == n.source_time {
                let checked_at = env.ledger().timestamp();
                env.storage()
                    .persistent()
                    .set(&key, &Quote { checked_at, ..q });
                keep(&env, &key);
                confirmed = confirmed.saturating_add(1);
            }
        }
        confirmed
    }

    /// Check a report and say what it holds, without storing anything.
    pub fn verify(env: Env, report: Report) -> Answer {
        match check(&env, &report) {
            Ok((a, _)) => a,
            Err(e) => panic_with_error!(&env, e),
        }
    }

    /// Take over the nodes Chainlink replaced a stock's nodes with. Anyone may show it: `config` is the
    /// new configuration of the stock's own contract, and `report` a report under it that enough of the
    /// present nodes signed. Their signatures cover the digest of `config`, so nobody else's word is
    /// needed. The report is then posted, and must pass under the new nodes as well. Like any report
    /// of the stock's own nodes, one made after an announcement of other nodes calls that off.
    pub fn replace_nodes(env: Env, config: Bytes, report: Report) {
        let key = Key::Nodes(report.asset.clone());
        let old: Nodes =
            stored(&env, &key).unwrap_or_else(|| panic_with_error!(&env, Error::UnknownAsset));
        let context: Bytes = report.context.clone().into();
        let new = configured(&env, &config)
            // An earlier configuration may name nodes Chainlink has since retired.
            .filter(|n| n.chain == old.chain && n.aggregator == old.aggregator)
            .filter(|n| n.count > old.count && valid(n))
            .filter(|n| context.slice(0..32) == Bytes::from(n.digest.clone()))
            .unwrap_or_else(|| panic_with_error!(&env, Error::NotItsConfig));
        if let Err(e) = signed_by(&env, &old, &report, &context) {
            panic_with_error!(&env, e);
        }
        let digest = new.digest.clone();
        env.storage().persistent().set(&key, &new);
        let announced = Key::Next(report.asset.clone());
        if stored::<Proposal>(&env, &announced).is_some_and(|p| p.nodes.digest == digest) {
            env.storage().persistent().remove(&announced);
        }
        env.events().publish_event(&NodesChanged {
            asset: report.asset.clone(),
            digest,
        });
        keep(&env, &key);
        take(&env, &Vec::from_array(&env, [report]));
    }

    /// Announce the nodes Chainlink uses for `asset` now, when the present ones cannot hand over
    /// themselves. Watchers only. They count from `NODES_DELAY` on; until then only the present ones
    /// do, and any report those make from now on calls this off (see `post`).
    pub fn propose(env: Env, by: Address, asset: Symbol, nodes: Nodes) {
        watcher(&env, &by);
        let key = Key::Next(asset.clone());
        if !env.storage().persistent().has(&Key::Nodes(asset.clone())) {
            panic_with_error!(&env, Error::UnknownAsset);
        }
        // A digest already in use, for this stock or another, would never count or would let one
        // stock's reports price the other.
        let used = setting::<Vec<Symbol>>(&env, &Key::Assets).iter().any(|a| {
            let now = stored::<Nodes>(&env, &Key::Nodes(a.clone()));
            let next = stored::<Proposal>(&env, &Key::Next(a)).map(|p| p.nodes);
            now.into_iter()
                .chain(next)
                .any(|n| n.digest == nodes.digest)
        });
        if env.storage().persistent().has(&key) {
            panic_with_error!(&env, Error::AlreadyProposed);
        }
        if used || !valid(&nodes) {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let from = env.ledger().timestamp().saturating_add(NODES_DELAY);
        env.events().publish_event(&NodesProposed {
            asset,
            digest: nodes.digest.clone(),
            from,
        });
        env.storage()
            .persistent()
            .set(&key, &Proposal { nodes, from });
        keep(&env, &key);
    }

    /// Call off the announced nodes of `asset`. Any watcher may.
    pub fn withdraw(env: Env, by: Address, asset: Symbol) {
        watcher(&env, &by);
        let key = Key::Next(asset.clone());
        let Some(p) = stored::<Proposal>(&env, &key) else {
            panic_with_error!(&env, Error::NotProposed)
        };
        env.storage().persistent().remove(&key);
        env.events().publish_event(&NodesWithdrawn {
            asset,
            digest: p.nodes.digest,
        });
    }

    // ---- views ------------------------------------------------------------------------------

    /// The newest prices of several stocks, in order. Fails on one that has none.
    pub fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote> {
        let mut out = Vec::new(&env);
        for a in assets.iter() {
            match stored(&env, &Key::Quote(a)) {
                Some(q) => out.push_back(q),
                None => panic_with_error!(&env, Error::UnknownAsset),
            }
        }
        out
    }

    /// A time after which some price this feed carries is known to have changed. 0 before the first
    /// change.
    pub fn moved_at(env: Env) -> u64 {
        setting(&env, &Key::MovedAt)
    }

    /// The nodes that sign `asset`'s price.
    pub fn nodes(env: Env, asset: Symbol) -> Nodes {
        stored(&env, &Key::Nodes(asset))
            .unwrap_or_else(|| panic_with_error!(&env, Error::UnknownAsset))
    }

    /// The nodes announced for `asset`, if any.
    pub fn next_nodes(env: Env, asset: Symbol) -> Option<Proposal> {
        stored(&env, &Key::Next(asset))
    }

    pub fn watchers(env: Env) -> Vec<Address> {
        setting(&env, &Key::Watchers)
    }

    /// Which feeds these are.
    pub fn source(env: Env) -> String {
        setting(&env, &Key::Source)
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        let list: Vec<Symbol> = setting(&env, &Key::Assets);
        let mut out = Vec::new(&env);
        for s in list.iter() {
            out.push_back(Asset::Other(s));
        }
        out
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }
}

#[cfg(test)]
mod test;
