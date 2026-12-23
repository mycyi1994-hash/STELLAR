// The oracles that already live on Stellar testnet, where each keeps the four prices they share, and
// how old a price of each may be before its adapter gives none.
//
// Each oracle writes a price again when it has moved, and at the latest after a time of its own
// when it has not. A price older than that comes from an oracle that stopped, so an adapter's limit
// is its oracle's own longest wait plus a margin, not one number for all three:
//
//   Chainlink  a feed that stands still is written once a day. USDC's twelve rounds to 23 Dec 2026
//              are 1,439 minutes apart each (`get_round` on its contract).
//   RedStone   every six hours. In the seven days to 23 Dec 2026 its contract's events show no feed
//              waiting longer than 6 h 9 min.
//   Reflector  a round every five minutes.
//
// Chainlink's ids are its data ids (docs.chain.link/data-feeds/stellar), padded to 32 bytes.
const HOUR = 3600;

// Reflector's oracle of external exchange rates on testnet.
export const REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";

/** `renews`: the longest the oracle leaves a still price unwritten. `maxAge`: the adapter's limit. */
export const ORACLES = {
  chainlink: { name: "Chainlink Data Feeds on Stellar", id: "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4", kind: "Chainlink", renews: 24 * HOUR, maxAge: 26 * HOUR },
  redstone: { name: "RedStone on Stellar", id: "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3", kind: "RedStone", renews: 6 * HOUR, maxAge: 7 * HOUR },
  reflector: { name: "Reflector, external exchanges (SEP-40)", id: REFLECTOR, kind: "Sep40", renews: 300, maxAge: HOUR },
};
export const CHAINLINK_IDS = { XLM: "017be2f55a000332", BTC: "01a0b4d920000332", ETH: "01d585327c000332", USDC: "01a80ff216000332" };
export const CRYPTO = Object.keys(CHAINLINK_IDS);

/** How an adapter finds `asset` in an oracle of `kind`. */
const LOOKUP = { Chainlink: (s) => CHAINLINK_IDS[s].padEnd(64, "0"), RedStone: (s) => s, Sep40: (s) => s };

/** The constructor arguments of the adapter in front of oracle `name`. */
export function adapterArgs(name) {
  const o = ORACLES[name];
  const feeds = CRYPTO.map((asset) => ({ asset, lookup: { [o.kind]: LOOKUP[o.kind](asset) } }));
  // Past that age an adapter gives no price at all: an oracle that stopped must not hold the others back.
  return { source: o.name, oracle: o.id, feeds, max_age: String(o.maxAge) };
}

/** Each adapter's limit, as the record keeps it. */
export const AGES = Object.fromEntries(Object.entries(ORACLES).map(([k, o]) => [k, o.maxAge]));

/**
 * The ages in the rules of the guard over these three. The guard has one number for its two signed
 * sources, Chainlink and RedStone: the longer of their limits, so that it cuts neither short. Each
 * adapter cuts its own. The witness, Reflector, has its say for as long as its adapter gives a price.
 */
export function openAges() {
  const signed = Math.max(ORACLES.chainlink.maxAge, ORACLES.redstone.maxAge);
  return { signed_max_age: signed, witness_max_age: ORACLES.reflector.maxAge, max_still: signed };
}
