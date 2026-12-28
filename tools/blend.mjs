// sMAG7 as collateral on Blend (testnet): a Blend v2 pool, deployed through Blend's own pool factory
// and backstop, that lends Blend's testnet USDC against sMAG7 priced by NavFeed (the vault's NAV,
// only while PriceGuard accepts the prices). The same pool also takes a tokenized stock: a test
// AAPL token that this script issues itself (no real token, no backing), to show that NavFeed can
// price any issuer's stock token as Blend collateral.
//
//   node blend.mjs            set up the pool (resumes; state in deployments/blend-testnet.json)
//   node blend.mjs --demo     a new account buys sMAG7, posts it as collateral and borrows USDC in one
//                             transaction with Chainlink's newest signed prices, then borrows against
//                             test AAPL the script's issuer gives it. --wait=30: wait up to 30 minutes
//                             (default 2) for a price that Stellar does not have yet
//   node blend.mjs --open [--demo]   the same for a second pool that lends against XLM. Its NavFeed
//                             asks the guard that reads Chainlink, RedStone and Reflector on Stellar
//                             (`open` in deployments/testnet.json): no relayer of ours is involved.
//   node blend.mjs --strict [--demo] a third pool, which lends against the test AAPL token only. Its
//                             NavFeed asks the strict guard: two of Chainlink's signed prices, in
//                             regular New York hours, and nothing unsigned can let a price through.
//   node blend.mjs --share [--demo]  a fourth pool, for a test token that counts in today's shares:
//                             a contract of its own reports the shares behind one token, as a
//                             SEP-56 vault does (testing/ratio, a stand-in whose admin sets the
//                             number). --demo borrows against it, then has that contract count a
//                             ten for one split before the guard has: NavFeed has no price, and
//                             Blend lends nothing more, until the number is back.
//   node blend.mjs --cash     a sixth pool, which lends the dollar the app trades in (Circle's
//                             testnet USDC) against sMAG7 and every other token, priced by the
//                             same router. An account can supply that dollar to it and earn what
//                             borrowers pay; two accounts of ours supply the first $10,000.
//   node blend.mjs --products [--demo]  a fifth pool, for the baskets' and single stocks' tokens
//                             (deployments/products-testnet.json). Its oracle is the FeedRouter
//                             over their NavFeeds. --demo: a new account buys one of them from its
//                             vault, posts it and borrows USDC, and is refused a loan past the limit.
//   node blend.mjs --offer    the test issuer offers test AAPL for test XLM on the Stellar DEX, so an
//                             account made in a browser can get some without the issuer's key: the
//                             app's Build tab runs a loan on the strict pool that way. Run it again
//                             to fill the offer up.
//
// What a Blend pool needs before it lends: a backstop of BLND:USDC LP tokens large enough that
// blnd^4 * usdc >= 100k^5 (Blend's threshold). Blend's testnet faucet gives 5,000 BLND and 1,000
// USDC per account, so helper accounts collect it for the pool admin, who joins Blend's comet pool
// and deposits the LP tokens in Blend's backstop. Keys: the CLI identity `orbit7-blend` (admin);
// the helpers' and the issuer's keys in tools/.blend/ (gitignored, testnet only).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { Asset, Keypair, Networks, Operation, Transaction, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { Orbit7, SYMBOLS } from "../sdk/src/index.ts";
import { buyUsdc, client, deployment, explorer, friendbot, pad, serverFor } from "./stellar.mjs";

const BLEND = {
  factory: "CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6",
  backstop: "CBDVWXT433PRVTUNM56C3JREF3HIZHRBA64NB2C3B2UNCKIS65ZYCLZA",
  comet: "CA5UTUUPHYL5K22UBRUVC37EARZUGYOSGK3IKIXG2JLCC5ZZLI4BDWDM",
  BLND: "CB22KRA3YZVCNCQI64JQ5WE7UY2VAV7WFLK6A2JN3HEX56T2EDAFO7QF",
  USDC: "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU",
  faucet: "https://ewqw4hx7oa.execute-api.us-east-1.amazonaws.com/getAssets",
  source: "https://github.com/blend-capital/blend-utils/blob/main/testnet.contracts.json",
};
const S7 = 10_000_000n; // 7 decimals, Blend's scalar and both tokens'
const LP_TARGET = 23_000n * S7; // about 185k BLND + 14k USDC underlying: over Blend's threshold
const SUPPLY_USDC = 20_000n * S7;
const STOCK = { code: "AAPLtest", ticker: "AAPL" };
// The feed a new pool gets: NavFeed 3, the newest. After `npm run build:deployed` that is
// orbit7_navfeed_3.wasm (orbit7_navfeed_2.wasm is the strict pool's, orbit7_navfeed.wasm the first
// one, which the sMAG7 pool reads). In a checkout that was only built, it is orbit7_navfeed.wasm.
const NAVFEED = ["orbit7_navfeed_3", "orbit7_navfeed"].map((n) => `target/wasm32v1-none/release/${n}.wasm`).find((f) => existsSync(new URL(`../${f}`, import.meta.url)));
const OPEN = process.argv.includes("--open");
const STRICT = process.argv.includes("--strict");
const SHARE = process.argv.includes("--share");
const PRODUCTS = process.argv.includes("--products");
const CASH = process.argv.includes("--cash");
/** What each of our two accounts supplies to the cash pool, in dollars. */
const CASH_SEED = 5000;
// The share pool's token, and the contract that says how many shares one of it stands for. The
// feed believes a number from 0.9 to 1.2 in the guard's unit: room for years of dividends paid in
// shares, and narrower than the smallest split, three for two.
const SHARE_STOCK = { code: "AAPLshare", ticker: "AAPL" };
const SHARE_LIMITS = { min: 9_000_000n, max: 12_000_000n };
const RATIO = "target/wasm32v1-none/release/orbit7_test_ratio.wasm";
const XLM = Asset.native().contractId(Networks.TESTNET);
// The issuer's standing offer: test XLM for one test AAPL, and how many are on offer at a time.
// Friendbot gives a new account 10,000 XLM, so two cost it little and leave the rest for fees.
const OFFER = { price: "100", amount: "100000" };

const d = deployment();
const server = serverFor(d.rpcUrl);
const dir = new URL("./.blend/", import.meta.url);
const stateFile = new URL("../deployments/blend-testnet.json", import.meta.url);
mkdirSync(dir, { recursive: true });
let state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
// A pool belongs to one vault: after a vault redeploy, start a new pool and keep the old one's ids.
if (state.vault && state.vault !== d.contracts.vault && !process.argv.includes("--demo")) {
  const { vault, navfeed, pool, stock, previous = [], open, strict, share } = state;
  state = { previous: pool ? [...previous, { vault, navfeed, pool }] : previous, stock, open, strict, share };
}
// The XLM pool belongs to one guard in the same way.
if (OPEN && state.open?.guard && state.open.guard !== d.open.guard && !process.argv.includes("--demo")) {
  const { guard, navfeed, pool, previous = [] } = state.open;
  state.open = { previous: pool ? [...previous, { guard, navfeed, pool }] : previous };
}
/** What belongs to the pool this run is about. Accounts and the faucet's helpers are shared. */
// The strict pool, to its guard.
if (STRICT && state.strict?.guard && state.strict.guard !== d.contracts.strictGuard && !process.argv.includes("--demo")) {
  const { guard, navfeed, pool, previous = [] } = state.strict;
  state.strict = { previous: pool ? [...previous, { guard, navfeed, pool }] : previous };
}
// The share pool, to the 24/5 guard.
if (SHARE && state.share?.guard && state.share.guard !== d.contracts.guard && !process.argv.includes("--demo")) {
  const { guard, navfeed, pool, stock, ratio, previous = [] } = state.share;
  state.share = { previous: pool ? [...previous, { guard, navfeed, pool, ratio }] : previous, stock };
}
// The baskets and single stocks beside sMAG7, and the router over their feeds.
const more = PRODUCTS || CASH ? JSON.parse(readFileSync(new URL("../deployments/products-testnet.json", import.meta.url), "utf8")) : null;
// The products' pool belongs to one router.
if (PRODUCTS && state.products?.router && state.products.router !== more.router && !process.argv.includes("--demo")) {
  const { router, pool, previous = [] } = state.products;
  state.products = { previous: pool ? [...previous, { router, pool }] : previous };
}
// The cash pool belongs to one router too.
if (CASH && state.cash?.router && state.cash.router !== more.router) {
  const { router, pool, previous = [] } = state.cash;
  state.cash = { previous: pool ? [...previous, { router, pool }] : previous };
}
const st = CASH ? (state.cash ??= {}) : PRODUCTS ? (state.products ??= {}) : SHARE ? (state.share ??= {}) : STRICT ? (state.strict ??= {}) : OPEN ? (state.open ??= {}) : state;
const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 1) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const big = (x) => BigInt(x);
const usd = (x) => (Number(x) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 2 });

function cliKey(name) {
  const run = (args) => execFileSync("stellar", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    run(["keys", "address", name]);
  } catch {
    run(["keys", "generate", name, "--network", "testnet", "--fund"]);
  }
  return Keypair.fromSecret(run(["keys", "secret", name]));
}

function localKey(file) {
  const f = new URL(file, dir);
  if (!existsSync(f)) writeFileSync(f, JSON.stringify({ secret: Keypair.random().secret() }), { mode: 0o600 });
  return Keypair.fromSecret(JSON.parse(readFileSync(f, "utf8")).secret);
}

/** Blend's faucet returns a transaction (trustlines + 1,000 USDC + 5,000 BLND ...) for us to sign. */
async function faucet(kp) {
  const r = await fetch(`${BLEND.faucet}?userId=${kp.publicKey()}`);
  if (!r.ok) throw new Error(`Blend faucet: HTTP ${r.status}`);
  const tx = new Transaction(xdr.TransactionEnvelope.fromXdr(await r.text(), "base64"), Networks.TESTNET);
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") throw new Error(`Blend faucet transaction ${sent.status}`);
  const res = await server.pollTransaction(sent.hash, { attempts: 60 });
  if (res.status !== "SUCCESS") throw new Error(`Blend faucet transaction ${res.status}`);
  return sent.hash;
}

async function classicAsset(contractId) {
  const name = await (await client(d, contractId)).name();
  const [code, issuer] = name.result.split(":");
  return new Asset(code, issuer);
}

async function pay(from, to, assets) {
  const b = new TransactionBuilder(await server.getAccount(from.publicKey()), { fee: "10000", networkPassphrase: d.passphrase });
  for (const [asset, amount] of assets) b.addOperation(Operation.payment({ destination: to, asset, amount }));
  const tx = b.setTimeout(60).build();
  tx.sign(from);
  const sent = await server.sendTransaction(tx);
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== "SUCCESS") throw new Error(`payment ${res.status}`);
  return sent.hash;
}

async function balance(token, who) {
  return big((await (await client(d, token)).balance({ id: who })).result);
}

async function send(c, method, args) {
  const tx = await c[method](args);
  const sent = await pad(tx).signAndSend();
  const hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash;
  let result = null;
  try {
    result = sent.result; // void calls have nothing to parse
  } catch {}
  return { hash, result };
}

// ---- setup ------------------------------------------------------------------------------------

async function collect(admin) {
  const [blndAsset, usdcAsset] = await Promise.all([classicAsset(BLEND.BLND), classicAsset(BLEND.USDC)]);
  if (!state.adminFaucet) {
    // The faucet serves an account once; an admin that already holds BLND was served for an earlier pool.
    const held = await balance(BLEND.BLND, admin.publicKey()).catch(() => 0n);
    state.adminFaucet = held > 0n ? "served for an earlier pool" : await faucet(admin);
    save();
  }
  const need = (LP_TARGET * 81n) / 10n; // 8.1 BLND per LP token, with a margin
  // The faucet serves an account once: new helpers continue after those an earlier pool used.
  state.helpers ??= readdirSync(dir).filter((f) => f.startsWith("helper-")).length;
  // One at a time: the faucet signs with one account, so parallel requests share a sequence number.
  for (let tries = 0; tries < 80; tries++) {
    const blnd = await balance(BLEND.BLND, admin.publicKey());
    if (blnd >= need) break;
    if (tries === 0) console.log(`admin holds ${usd(blnd)} BLND; needs ${usd(need)}`);
    const i = state.helpers;
    const kp = localKey(`helper-${i}.json`);
    try {
      await friendbot(kp.publicKey()).catch(() => {});
      const held = await balance(BLEND.BLND, kp.publicKey()).catch(() => 0n);
      if (held < 5000n * S7) await faucet(kp);
      await pay(kp, admin.publicKey(), [
        [blndAsset, "5000"],
        [usdcAsset, "1000"],
      ]);
      state.helpers = i + 1;
      save();
    } catch (e) {
      console.log(`  helper ${i}: ${e.message}; retrying`);
      await sleep(5000);
    }
  }
}

/** A classic asset of the test issuer's, with its token contract: the stand-in for an issuer's stock token. */
async function issue(stock) {
  const issuer = localKey("stock-issuer.json");
  await friendbot(issuer.publicKey()).catch(() => {});
  const asset = new Asset(stock.code, issuer.publicKey());
  const token = asset.contractId(d.passphrase);
  const built = new TransactionBuilder(await server.getAccount(issuer.publicKey()), { fee: "10000", networkPassphrase: d.passphrase })
    .addOperation(Operation.createStellarAssetContract({ asset }))
    .setTimeout(60)
    .build();
  const tx = await server.prepareTransaction(built);
  tx.sign(issuer);
  const sent = await server.sendTransaction(tx);
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== "SUCCESS") throw new Error(`stock token contract ${res.status}`);
  return { ...stock, issuer: issuer.publicKey(), token, deploy: sent.hash, note: "issued by tools/blend.mjs for this test; not a real security and not backed by one" };
}

const deploy = (wasm, args) =>
  execFileSync("stellar", ["contract", "deploy", "--wasm", wasm, "--source", "orbit7-blend", "--network", "testnet", "--", ...args], {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();

async function setup() {
  const admin = cliKey("orbit7-blend");
  const A = admin.publicKey();
  const sign = (id) => client(d, id, admin.secret());
  state.admin = A;
  state.blend = BLEND;
  if (PRODUCTS || CASH) st.router = more.router;
  else if (SHARE) st.guard = d.contracts.guard;
  else if (STRICT) st.guard = d.contracts.strictGuard;
  else if (OPEN) st.guard = d.open.guard;
  else state.vault = d.contracts.vault;
  // The stand-in for an issuer's stock token: one test unit counts as one AAPL share.
  if (!OPEN && !SHARE && !state.stock) {
    state.stock = await issue(STOCK);
    save();
  }
  // The share pool's token, and the contract that reports the shares behind one: one, to begin with.
  if (SHARE && !st.stock) {
    st.stock = await issue(SHARE_STOCK);
    save();
  }
  if (SHARE && !st.ratio) {
    st.ratio = deploy(RATIO, ["--admin", A, "--per_token", String(S7)]);
    save();
  }
  // NavFeed prices this vault's sMAG7 and the test stock for Blend, and both testnet USDCs at $1.
  // For the XLM pool: no vault, XLM under the guard's ticker, and Blend's USDC at $1.
  // For the strict pool: no vault, the test stock under the strict guard, and Blend's USDC at $1.
  // Every token here keeps its count through a stock split (`unit: Token`).
  // Except the share pool's: it counts in today's shares (`unit: Share`), by the number its
  // contract reports, and the feed believes that number between the two limits only.
  const listed = (token, ticker) => JSON.stringify([{ token, ticker, shares: "One", unit: "Token" }]);
  const reported = (token, ticker, by) =>
    JSON.stringify([{ token, ticker, shares: { Reported: { by, min: String(SHARE_LIMITS.min), max: String(SHARE_LIMITS.max) } }, unit: "Share" }]);
  const feed = SHARE
    ? ["--dollars", JSON.stringify([BLEND.USDC]), "--guard", d.contracts.guard, "--stocks", reported(st.stock?.token, SHARE_STOCK.ticker, st.ratio)]
    : STRICT
    ? ["--dollars", JSON.stringify([BLEND.USDC]), "--guard", d.contracts.strictGuard, "--stocks", listed(state.stock.token, STOCK.ticker)]
    : OPEN
      ? ["--dollars", JSON.stringify([BLEND.USDC]), "--guard", d.open.guard, "--stocks", listed(XLM, "XLM")]
      : ["--vault", JSON.stringify(d.contracts.vault), "--dollars", JSON.stringify([BLEND.USDC, d.contracts.usd]),
          "--guard", d.contracts.guard, "--stocks", listed(state.stock.token, STOCK.ticker)];
  // The products' pool asks the router, which asks each token's own NavFeed.
  if (!PRODUCTS && !CASH) st.navfeed ??= process.env.NAVFEED_ID || deploy(NAVFEED, feed);
  save();

  if (!st.backstopDeposit) await collect(admin);

  // 1. BLND:USDC LP tokens from Blend's comet pool.
  const comet = await sign(BLEND.comet);
  let lp = await balance(BLEND.comet, A);
  if (!st.backstopDeposit && lp < LP_TARGET) {
    const tokens = (await comet.get_tokens()).result;
    const max = tokens.map((t) => (t === BLEND.BLND ? 190_000n * S7 : 15_000n * S7));
    const r = await send(comet, "join_pool", { pool_amount_out: LP_TARGET - lp, max_amounts_in: max, user: A });
    st.cometJoin = r.hash;
    save();
    lp = await balance(BLEND.comet, A);
  }
  console.log(`LP tokens: ${usd(lp)}`);

  // 2. The pool, from Blend's factory, priced by NavFeed.
  if (!st.pool) {
    const factory = await sign(BLEND.factory);
    const r = await send(factory, "deploy", {
      admin: A,
      name: CASH ? "Orbit7 Cash" : PRODUCTS ? "Orbit7 Stocks" : SHARE ? "Orbit7 share" : STRICT ? "Orbit7 strict" : OPEN ? "Orbit7 XLM" : "Orbit7 sMAG7",
      salt: Buffer.from(Keypair.random().rawPublicKey()),
      oracle: PRODUCTS || CASH ? st.router : st.navfeed,
      backstop_take_rate: 1_000_000, // 10% of interest to the backstop
      // Collateral in several of the tokens at once, and the loan.
      max_positions: PRODUCTS || CASH ? 6 : 4,
      min_collateral: 0n,
    });
    st.pool = r.result;
    st.poolDeploy = r.hash;
    save();
  }
  console.log(`pool ${st.pool}`);
  const pool = await sign(st.pool);

  // 3. Reserves: sMAG7 and the test stock are collateral only (each counts at 50% of its value); USDC
  // can be borrowed.
  const collateral = (index, c_factor, supply_cap) => ({ index, decimals: 7, c_factor, l_factor: 0, util: 5_000_000, max_util: 9_000_000, r_base: 1_000, r_one: 0, r_two: 0, r_three: 0, reactivity: 0, supply_cap, enabled: true });
  const lent = { index: 1, decimals: 7, c_factor: 0, l_factor: 9_500_000, util: 8_000_000, max_util: 9_500_000, r_base: 5_000, r_one: 400_000, r_two: 2_000_000, r_three: 10_000_000, reactivity: 20, supply_cap: 10_000_000n * S7, enabled: true };
  // XLM counts at 75% of its value: it has three oracles and a deep market, a stock token has not.
  // The cash pool: sMAG7 and every other token as collateral, and the app's own dollar to borrow.
  const reserves = CASH ? [[d.contracts.vault, collateral(0, 5_000_000, 1_000_000n * S7)], ...more.products.map((e, i) => [e.vault, collateral(i + 1, 5_000_000, 100_000n * S7)]), [d.contracts.usd, { ...lent, index: more.products.length + 1 }]] : PRODUCTS ? [...more.products.map((e, i) => [e.vault, collateral(i, 5_000_000, 100_000n * S7)]), [BLEND.USDC, { ...lent, index: more.products.length }]] : SHARE ? [[st.stock.token, collateral(0, 5_000_000, 10_000n * S7)], [BLEND.USDC, lent]] : STRICT ? [[state.stock.token, collateral(0, 5_000_000, 10_000n * S7)], [BLEND.USDC, lent]] : OPEN ? [[XLM, collateral(0, 7_500_000, 10_000_000n * S7)], [BLEND.USDC, lent]] : [
    [d.contracts.vault, { index: 0, decimals: 7, c_factor: 5_000_000, l_factor: 0, util: 5_000_000, max_util: 9_000_000, r_base: 1_000, r_one: 0, r_two: 0, r_three: 0, reactivity: 0, supply_cap: 1_000_000n * S7, enabled: true }],
    [BLEND.USDC, { index: 1, decimals: 7, c_factor: 0, l_factor: 9_500_000, util: 8_000_000, max_util: 9_500_000, r_base: 5_000, r_one: 400_000, r_two: 2_000_000, r_three: 10_000_000, reactivity: 20, supply_cap: 10_000_000n * S7, enabled: true }],
    [state.stock.token, { index: 2, decimals: 7, c_factor: 5_000_000, l_factor: 0, util: 5_000_000, max_util: 9_000_000, r_base: 1_000, r_one: 0, r_two: 0, r_three: 0, reactivity: 0, supply_cap: 10_000n * S7, enabled: true }],
  ];
  st.reserves ??= {};
  for (const [asset, metadata] of reserves) {
    if (st.reserves[asset]) continue;
    const q = await send(pool, "queue_set_reserve", { asset, metadata });
    const s = await send(pool, "set_reserve", { asset });
    st.reserves[asset] = { queue: q.hash, set: s.hash, ...metadata, supply_cap: String(metadata.supply_cap) };
    save();
  }

  // 4. Backstop deposit, then the admin turns the pool on.
  if (!st.backstopDeposit) {
    const backstop = await sign(BLEND.backstop);
    const r = await send(backstop, "deposit", { from: A, pool_address: st.pool, amount: lp });
    st.backstopDeposit = r.hash;
    save();
  }
  const bs = (await (await client(d, BLEND.backstop)).pool_data({ pool: st.pool })).result;
  const b = big(bs.blnd) / S7;
  const u = big(bs.usdc) / S7;
  const threshold = Number((b ** 4n * u * 10_000n) / 10n ** 25n) / 100; // % of Blend's threshold
  console.log(`backstop: ${usd(bs.blnd)} BLND + ${usd(bs.usdc)} USDC = ${threshold}% of the threshold`);
  st.backstop = { blnd: String(bs.blnd), usdc: String(bs.usdc), threshold_pct: threshold };
  if (!st.activate) {
    const r = await send(pool, "set_status", { pool_status: 0 });
    st.activate = r.hash;
    save();
  }

  // 5. USDC for borrowers.
  if (CASH) {
    // The app's dollar, bought on the testnet DEX by two new accounts of ours and supplied by them:
    // they are the pool's first lenders, like any account that supplies from the app.
    st.seeds ??= [];
    for (let i = st.seeds.length; i < 2; i++) {
      const kp = localKey(`cash-seed-${i}.json`);
      await friendbot(kp.publicKey()).catch(() => {});
      const has = () => balance(d.contracts.usd, kp.publicKey()).catch(() => 0n);
      if ((await has()) < BigInt(CASH_SEED) * S7) await buyUsdc(d, kp, CASH_SEED);
      // The purchase is a classic transaction: the RPC that simulates the supply sees it a ledger or two later.
      for (let t = 0; t < 20 && (await has()) < BigInt(CASH_SEED) * S7; t++) await sleep(2000);
      const r = await send(await client(d, st.pool, kp.secret()), "submit", {
        from: kp.publicKey(),
        spender: kp.publicKey(),
        to: kp.publicKey(),
        requests: [{ request_type: 0, address: d.contracts.usd, amount: BigInt(CASH_SEED) * S7 }],
      });
      st.seeds.push({ account: kp.publicKey(), usdc: String(BigInt(CASH_SEED) * S7), supply: r.hash, at: new Date().toISOString() });
      save();
    }
    st.supply = st.seeds.at(-1).supply;
  }
  if (!st.supply) {
    // What the faucet's helpers brought beyond the backstop's share is what there is to lend.
    const have = await balance(BLEND.USDC, A);
    const r = await send(pool, "submit", {
      from: A,
      spender: A,
      to: A,
      requests: [{ request_type: 0, address: BLEND.USDC, amount: have < SUPPLY_USDC ? have : SUPPLY_USDC }],
    });
    st.supply = r.hash;
    save();
  }
  const cfg = (await pool.get_config()).result;
  console.log(`pool status ${cfg.status}; ${usd(await balance(CASH ? d.contracts.usd : BLEND.USDC, st.pool))} USDC in the pool`);
  save();
}

// ---- demo -------------------------------------------------------------------------------------

/** `method` in one transaction with signed reports that the feeds do not have yet. Our relayer posts
 *  them too, so this waits for a fresh one and has to be quicker; after --wait minutes the call goes alone. */
async function sendWithPrices(kp, id, method, args) {
  const orbit7 = new Orbit7({ contracts: d.contracts, rpcUrl: d.rpcUrl });
  const [bundle, target] = await Promise.all([client(d, d.contracts.bundle, kp.secret()), client(d, id, kp.secret())]);
  const minutes = Number(/--wait=(\d+)/.exec(process.argv.join(" "))?.[1] ?? 2);
  console.log(`waiting up to ${minutes} min for a price the feeds do not have yet`);
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; await sleep(500)) {
    const prices = await orbit7.newer(SYMBOLS).catch(() => []);
    if (!prices.length) continue;
    try {
      const { hash } = await send(bundle, "call", { user: kp.publicKey(), prices, contract: id, function: method, args: target.spec.funcArgsToScVals(method, args) });
      return { hash, carried: prices.flatMap((p) => p.reports.map((r) => r.asset)) };
    } catch (e) {
      console.log("not this time:", String(e?.message ?? e).split("\n")[0].slice(0, 160));
    }
  }
  return { hash: (await send(target, method, args)).hash, carried: [] };
}

async function demo() {
  if (!state.pool) throw new Error("run `node blend.mjs` first");
  const kp = Keypair.random();
  const me = kp.publicKey();
  const sign = (id) => client(d, id, kp.secret());
  await friendbot(me);
  const vault = await sign(d.contracts.vault);
  const out = { account: me, steps: [] };
  const step = (what, hash) => {
    out.steps.push({ what, tx: hash });
    console.log(`${what}: ${explorer(hash)}`);
  };

  step("buy USDC on the DEX", await buyUsdc(d, kp, 250));
  step("order $200 of sMAG7", (await send(vault, "place_buy", { user: me, usd_in: 200n * S7 })).hash);
  let shares = 0n;
  for (let i = 0; i < 40 && shares === 0n; i++) {
    await sleep(10_000);
    const ready = (await vault.settle({ max: 10 })).result;
    if (ready > 0) step("fill", (await send(vault, "settle", { max: 10 })).hash);
    shares = await balance(d.contracts.vault, me);
  }
  if (shares === 0n) throw new Error("the order did not fill (market closed or prices held?)");
  // A classic account needs a trustline to receive Blend's USDC.
  const usdcAsset = await classicAsset(BLEND.USDC);
  const t = new TransactionBuilder(await server.getAccount(me), { fee: "10000", networkPassphrase: d.passphrase })
    .addOperation(Operation.changeTrust({ asset: usdcAsset }))
    .setTimeout(60)
    .build();
  t.sign(kp);
  await server.pollTransaction((await server.sendTransaction(t)).hash, { attempts: 30 });

  const nav = big((await (await client(d, state.navfeed)).lastprice({ asset: { tag: "Stellar", values: [d.contracts.vault] } })).result?.price ?? 0);
  if (nav === 0n) throw new Error("NavFeed has no price now: the guard refuses, so Blend would too");
  const value = (shares * nav) / 100_000_000n; // dollars, 7 decimals
  const borrow = (value * 40n) / 100n; // 40% of the value: under the 50% collateral factor
  const pool = await sign(state.pool);
  const r = await sendWithPrices(kp, state.pool, "submit", {
    from: me,
    spender: me,
    to: me,
    requests: [
      { request_type: 2, address: d.contracts.vault, amount: shares },
      { request_type: 4, address: BLEND.USDC, amount: borrow },
    ],
  });
  const carried = r.carried.length ? `, with Chainlink's newest signed price of ${r.carried.join(", ")} in the same transaction` : "";
  step(`post ${usd(shares)} sMAG7 ($${usd(value)}) and borrow ${usd(borrow)} USDC${carried}`, r.hash);
  // Asking for more than the collateral allows is refused by Blend.
  const tooMuch = await pool.submit({
    from: me,
    spender: me,
    to: me,
    requests: [{ request_type: 4, address: BLEND.USDC, amount: (value * 20n) / 100n }],
  });
  out.over_borrow_refused = /Error\(Contract, #\d+\)/.exec(tooMuch.simulation?.error ?? "")?.[0];
  if (!out.over_borrow_refused) throw new Error("Blend did not refuse a loan past the limit");
  console.log(`borrowing another 20% of the value: ${out.over_borrow_refused}`);
  const repay = await send(pool, "submit", {
    from: me,
    spender: me,
    to: me,
    requests: [{ request_type: 5, address: BLEND.USDC, amount: borrow / 2n }],
  });
  step(`repay ${usd(borrow / 2n)} USDC`, repay.hash);
  // The same loan against a tokenized stock: the issuer gives this account 2 test AAPL.
  const issuer = localKey("stock-issuer.json");
  const stock = new Asset(state.stock.code, state.stock.issuer);
  const trust = new TransactionBuilder(await server.getAccount(me), { fee: "10000", networkPassphrase: d.passphrase })
    .addOperation(Operation.changeTrust({ asset: stock }))
    .setTimeout(60)
    .build();
  trust.sign(kp);
  await server.pollTransaction((await server.sendTransaction(trust)).hash, { attempts: 30 });
  step(`receive 2 ${stock.code} from the test issuer`, await pay(issuer, me, [[stock, "2"]]));
  const px = big((await (await client(d, state.navfeed)).lastprice({ asset: { tag: "Stellar", values: [state.stock.token] } })).result?.price ?? 0);
  if (px === 0n) throw new Error("NavFeed has no AAPL price now");
  const worth = (2n * S7 * px) / 100_000_000n;
  const lend = (worth * 40n) / 100n;
  const s = await send(pool, "submit", {
    from: me,
    spender: me,
    to: me,
    requests: [
      { request_type: 2, address: state.stock.token, amount: 2n * S7 },
      { request_type: 4, address: BLEND.USDC, amount: lend },
    ],
  });
  step(`post 2 ${stock.code} ($${usd(worth)} at the guard's AAPL price) and borrow ${usd(lend)} USDC`, s.hash);
  const positions = (await pool.get_positions({ address: me })).result;
  out.positions = JSON.parse(JSON.stringify(positions, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  state.demo = { at: new Date().toISOString(), ...out };
  save();
}

/** A new account posts XLM and borrows USDC, at the price three oracles on Stellar agree on. */
async function demoOpen() {
  if (!st.pool) throw new Error("run `node blend.mjs --open` first");
  const kp = Keypair.random();
  const me = kp.publicKey();
  await friendbot(me);
  const out = { account: me, steps: [] };
  const step = (what, hash) => {
    out.steps.push({ what, tx: hash });
    console.log(`${what}: ${explorer(hash)}`);
  };
  const t = new TransactionBuilder(await server.getAccount(me), { fee: "10000", networkPassphrase: d.passphrase })
    .addOperation(Operation.changeTrust({ asset: await classicAsset(BLEND.USDC) }))
    .setTimeout(60)
    .build();
  t.sign(kp);
  await server.pollTransaction((await server.sendTransaction(t)).hash, { attempts: 30 });
  const [verdict, picks] = (await (await client(d, d.open.guard)).verdict_and_sources({ assets: ["XLM"] })).result;
  const px = big((await (await client(d, st.navfeed)).lastprice({ asset: { tag: "Stellar", values: [XLM] } })).result?.price ?? 0);
  if (px === 0n) throw new Error(`NavFeed has no XLM price now (the guard says ${verdict.reason}), so Blend would lend nothing`);
  const NAMES = ["Chainlink", "Reflector", "RedStone"];
  out.price = { usd: Number(px) / 1e8, from: NAMES[picks[0].price], agreed_by: NAMES[picks[0].check] };
  console.log(`XLM $${out.price.usd}: ${out.price.from}'s price, ${out.price.agreed_by} agrees`);
  const posted = 2_000n * S7;
  const value = (posted * px) / 100_000_000n; // dollars, 7 decimals
  const borrow = (value * 60n) / 100n; // 60% of the value: under the 75% collateral factor
  const pool = await client(d, st.pool, kp.secret());
  const loan = await send(pool, "submit", {
    from: me,
    spender: me,
    to: me,
    requests: [
      { request_type: 2, address: XLM, amount: posted },
      { request_type: 4, address: BLEND.USDC, amount: borrow },
    ],
  });
  step(`post ${usd(posted)} XLM ($${usd(value)}) and borrow ${usd(borrow)} USDC`, loan.hash);
  const tooMuch = await pool.submit({ from: me, spender: me, to: me, requests: [{ request_type: 4, address: BLEND.USDC, amount: (value * 20n) / 100n }] });
  out.over_borrow_refused = /Error\(Contract, #\d+\)/.exec(tooMuch.simulation?.error ?? "")?.[0];
  if (!out.over_borrow_refused) throw new Error("Blend did not refuse a loan past the limit");
  console.log(`borrowing another 20% of the value: ${out.over_borrow_refused}`);
  const repay = await send(pool, "submit", { from: me, spender: me, to: me, requests: [{ request_type: 5, address: BLEND.USDC, amount: borrow / 2n }] });
  step(`repay ${usd(borrow / 2n)} USDC`, repay.hash);
  const positions = (await pool.get_positions({ address: me })).result;
  out.positions = JSON.parse(JSON.stringify(positions, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  st.demo = { at: new Date().toISOString(), ...out };
  save();
}

/** A new account posts test AAPL and borrows USDC, at a price that two of Chainlink's signed feeds
 *  agree on. Regular New York hours only: outside them the strict guard has no price. */
async function demoStrict() {
  if (!st.pool) throw new Error("run `node blend.mjs --strict` first");
  const kp = Keypair.random();
  const me = kp.publicKey();
  await friendbot(me);
  const out = { account: me, steps: [] };
  const step = (what, hash) => {
    out.steps.push({ what, tx: hash });
    console.log(`${what}: ${explorer(hash)}`);
  };
  const stock = new Asset(state.stock.code, state.stock.issuer);
  const t = new TransactionBuilder(await server.getAccount(me), { fee: "10000", networkPassphrase: d.passphrase })
    .addOperation(Operation.changeTrust({ asset: await classicAsset(BLEND.USDC) }))
    .addOperation(Operation.changeTrust({ asset: stock }))
    .setTimeout(60)
    .build();
  t.sign(kp);
  await server.pollTransaction((await server.sendTransaction(t)).hash, { attempts: 30 });
  step(`receive 2 ${stock.code} from the test issuer`, await pay(localKey("stock-issuer.json"), me, [[stock, "2"]]));
  const posted = 2n * S7;
  const pool = await client(d, st.pool, kp.secret());
  const price = async () => big((await (await client(d, st.navfeed)).lastprice({ asset: { tag: "Stellar", values: [state.stock.token] } })).result?.price ?? 0);
  // The first loan goes with Chainlink's newest signed prices in the same transaction, so it does
  // not depend on our relayer having posted them. The amount is from the price before it.
  const [verdict] = (await (await client(d, d.contracts.strictGuard)).verdict_and_sources({ assets: [STOCK.ticker] })).result;
  const before = await price();
  if (before === 0n) throw new Error(`NavFeed has no ${STOCK.ticker} price now (the strict guard says ${verdict.reason}): it has one in regular New York hours only`);
  const value = (posted * before) / 100_000_000n; // dollars, 7 decimals
  const borrow = (value * 40n) / 100n; // 40% of the value: under the 50% collateral factor
  const r = await sendWithPrices(kp, st.pool, "submit", {
    from: me,
    spender: me,
    to: me,
    requests: [
      { request_type: 2, address: state.stock.token, amount: posted },
      { request_type: 4, address: BLEND.USDC, amount: borrow },
    ],
  });
  const [, picks] = (await (await client(d, d.contracts.strictGuard)).verdict_and_sources({ assets: [STOCK.ticker] })).result;
  const NAMES = ["Chainlink's 24/5 feed", "Binance", "Chainlink's regular-hours feed"];
  out.price = { usd: Number(await price()) / 1e8, from: NAMES[picks[0].price], agreed_by: NAMES[picks[0].check] };
  const carried = r.carried.length ? `, with Chainlink's newest signed price of ${r.carried.join(", ")} in the same transaction` : "";
  step(`post 2 ${stock.code} ($${usd(value)}) and borrow ${usd(borrow)} USDC${carried}`, r.hash);
  console.log(`${STOCK.ticker} $${out.price.usd}: ${out.price.from}, and ${out.price.agreed_by} agrees`);
  const tooMuch = await pool.submit({ from: me, spender: me, to: me, requests: [{ request_type: 4, address: BLEND.USDC, amount: (value * 20n) / 100n }] });
  out.over_borrow_refused = /Error\(Contract, #\d+\)/.exec(tooMuch.simulation?.error ?? "")?.[0];
  if (!out.over_borrow_refused) throw new Error("Blend did not refuse a loan past the limit");
  console.log(`borrowing another 20% of the value: ${out.over_borrow_refused}`);
  const repay = await send(pool, "submit", { from: me, spender: me, to: me, requests: [{ request_type: 5, address: BLEND.USDC, amount: borrow / 2n }] });
  step(`repay ${usd(borrow / 2n)} USDC`, repay.hash);
  const positions = (await pool.get_positions({ address: me })).result;
  out.positions = JSON.parse(JSON.stringify(positions, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  st.demo = { at: new Date().toISOString(), ...out };
  save();
}

/** A new account borrows against the test token that counts in today's shares. Then the token's
 *  contract counts a ten for one split that the guard has not counted: NavFeed has no price, Blend
 *  lends nothing more against the token, and a repayment still goes through. The other order, and
 *  the moment both have counted it, need the guard's ratio to change, which takes a week's notice:
 *  those are in the contracts' tests (testing/ratio, contracts/navfeed). */
async function demoShare() {
  if (!st.pool) throw new Error("run `node blend.mjs --share` first");
  const admin = cliKey("orbit7-blend");
  const kp = Keypair.random();
  const me = kp.publicKey();
  await friendbot(me);
  const out = { account: me, steps: [] };
  const step = (what, hash) => {
    out.steps.push({ what, tx: hash });
    console.log(`${what}: ${explorer(hash)}`);
  };
  const stock = new Asset(st.stock.code, st.stock.issuer);
  const t = new TransactionBuilder(await server.getAccount(me), { fee: "10000", networkPassphrase: d.passphrase })
    .addOperation(Operation.changeTrust({ asset: await classicAsset(BLEND.USDC) }))
    .addOperation(Operation.changeTrust({ asset: stock }))
    .setTimeout(60)
    .build();
  t.sign(kp);
  await server.pollTransaction((await server.sendTransaction(t)).hash, { attempts: 30 });
  step(`receive 2 ${stock.code} from the test issuer`, await pay(localKey("stock-issuer.json"), me, [[stock, "2"]]));
  const posted = 2n * S7;
  const [guard, feed, ratio, pool] = await Promise.all([client(d, d.contracts.guard), client(d, st.navfeed), client(d, st.ratio, admin.secret()), client(d, st.pool, kp.secret())]);
  const dollars = (x) => (x === null ? null : Number(x) / 1e8);
  /** The guard's answer, the token's number and the feed's price. Three reads: a price posted in
   *  between shows as a feed that is not the guard's price times the number, so read again then. */
  const read = async () => {
    for (let i = 0; ; i++) {
      const [[v], p, per] = await Promise.all([
        guard.verdict_and_sources({ assets: [SHARE_STOCK.ticker] }).then((r) => r.result),
        feed.lastprice({ asset: { tag: "Stellar", values: [st.stock.token] } }).then((r) => r.result),
        ratio.per_token().then((r) => big(r.result)),
      ]);
      const now = { reason: v.reason, guard: big(v.prices[0] ?? 0), feed: p ? big(p.price) : null, per };
      const within = per >= SHARE_LIMITS.min && per <= SHARE_LIMITS.max;
      const expected = now.reason === 0 && within ? (now.guard * per) / S7 : null;
      if (now.feed === expected) return now;
      if (i === 5) throw new Error(`NavFeed says ${now.feed} where the guard's ${now.guard} times ${per} gives ${expected}`);
      await sleep(2000);
    }
  };
  const noted = (r) => ({ shares_per_token: Number(r.per) / 1e7, guard_reason: r.reason, guard_usd: dollars(r.guard), feed_usd: dollars(r.feed) });
  const set = async (per, what) => {
    step(what, (await send(ratio, "set", { per_token: per })).hash);
    const r = await read();
    console.log(`  the guard: reason ${r.reason}, $${dollars(r.guard)} a share; NavFeed: ${r.feed === null ? "no price" : `$${dollars(r.feed)} a token`}`);
    return r;
  };
  const borrowMore = (amount) => pool.submit({ from: me, spender: me, to: me, requests: [{ request_type: 4, address: BLEND.USDC, amount }] });
  // Blend's own refusals have a number. Without a price for the collateral its pool stops short of
  // one: the contract traps, which the network reports as a WasmVm error.
  const refusal = (tx) => /Error\((Contract, #\d+|WasmVm, \w+)\)/.exec(tx.simulation?.error ?? "")?.[0];

  // A run that stopped half way leaves the token's number where it was: start from one share a token.
  if ((await read()).per !== S7) await send(ratio, "set", { per_token: S7 });
  const before = await read();
  if (before.feed === null) throw new Error(`NavFeed has no ${SHARE_STOCK.ticker} price now (the guard says ${before.reason}, the token reports ${before.per})`);
  out.start = noted(before);
  const value = (posted * before.feed) / 100_000_000n; // dollars, 7 decimals
  const borrow = (value * 40n) / 100n; // 40% of the value: under the 50% collateral factor
  const r = await sendWithPrices(kp, st.pool, "submit", {
    from: me,
    spender: me,
    to: me,
    requests: [
      { request_type: 2, address: st.stock.token, amount: posted },
      { request_type: 4, address: BLEND.USDC, amount: borrow },
    ],
  });
  const carried = r.carried.length ? `, with Chainlink's newest signed price of ${r.carried.join(", ")} in the same transaction` : "";
  step(`post 2 ${stock.code} ($${usd(value)}) and borrow ${usd(borrow)} USDC${carried}`, r.hash);

  /** One dollar more, asked of the same loan and not sent, with everything Blend decides it by. */
  const oneMore = async (now) => {
    const [p, tx] = [(await pool.get_positions({ address: me })).result, await borrowMore(S7)];
    const loan = JSON.parse(JSON.stringify(p, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
    const r = { ...noted(now), ledger: Number(tx.simulation?.latestLedger), loan, answer: tx.simulation?.error ? refusal(tx) ?? "refused" : "lends" };
    console.log(`  1 USDC more, simulated at ledger ${r.ledger}: ${r.answer}`);
    return r;
  };
  // A dividend paid in shares: each token stands for 2% more of them, and is worth 2% more.
  const paid = await set((S7 * 102n) / 100n, "the token's contract reports 1.02 shares a token (a dividend paid in shares)");
  out.dividend = noted(paid);
  out.same_dollar = [await oneMore(paid)];
  // A ten for one split, on the token's side only. The guard still prices the stock.
  const window = await set((S7 * 102n) / 10n, "the token's contract counts a ten for one split: 10.2 shares a token. The guard has not counted it");
  if (window.feed !== null || window.reason !== 0) throw new Error("expected the guard to pass and NavFeed to have no price");
  out.same_dollar.push(await oneMore(window));
  const more = await borrowMore(S7);
  out.one_sided = { ...noted(window), borrow_refused: refusal(more) };
  if (!out.one_sided.borrow_refused) console.log(String(more.simulation?.error ?? "the simulation passed").split("\n").slice(0, 6).join("\n"));
  if (!out.one_sided.borrow_refused) throw new Error("Blend did not refuse a loan against a token without a price");
  console.log(`  borrowing 1 USDC more: ${out.one_sided.borrow_refused}`);
  // The number is back. (The guard's own ratio cannot follow before a week's notice has passed.)
  const back = await set((S7 * 102n) / 100n, "the token's contract reports 1.02 shares a token again");
  out.after = noted(back);
  out.same_dollar.push(await oneMore(back));
  const [a, b, c] = out.same_dollar;
  if (a.answer !== "lends" || b.answer === "lends" || c.answer !== "lends") throw new Error("the same dollar should be lent, refused and lent");
  if (new Set(out.same_dollar.map((x) => JSON.stringify(x.loan))).size !== 1) throw new Error("the loan changed between the three");
  // And what never needs a price: once more ten for one, and half the loan is paid back.
  await set((S7 * 102n) / 10n, "10.2 shares a token once more");
  const repay = await send(pool, "submit", { from: me, spender: me, to: me, requests: [{ request_type: 5, address: BLEND.USDC, amount: borrow / 2n }] });
  step(`repay ${usd(borrow / 2n)} USDC while the token has no price`, repay.hash);
  await set((S7 * 102n) / 100n, "1.02 shares a token");
  const again = await send(pool, "submit", { from: me, spender: me, to: me, requests: [{ request_type: 4, address: BLEND.USDC, amount: value / 20n }] });
  step(`borrow ${usd(value / 20n)} USDC more, now that there is a price`, again.hash);
  const positions = (await pool.get_positions({ address: me })).result;
  out.positions = JSON.parse(JSON.stringify(positions, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  st.demo = { at: new Date().toISOString(), ...out };
  save();
}

/** The test issuer's offer of test AAPL for test XLM. An issuer can offer any amount of its own
 *  asset; what is bought is made as it is bought. */
async function offer() {
  if (!state.stock) throw new Error("run `node blend.mjs` first");
  const issuer = localKey("stock-issuer.json");
  const stock = new Asset(state.stock.code, state.stock.issuer);
  const horizon = "https://horizon-testnet.stellar.org";
  const mine = async () =>
    (await (await fetch(`${horizon}/accounts/${issuer.publicKey()}/offers?limit=200`)).json())._embedded.records.find(
      (o) => o.selling.asset_code === stock.code && o.buying.asset_type === "native",
    );
  const had = await mine();
  const tx = new TransactionBuilder(await server.getAccount(issuer.publicKey()), { fee: "10000", networkPassphrase: d.passphrase })
    .addOperation(Operation.manageSellOffer({ selling: stock, buying: Asset.native(), amount: OFFER.amount, price: OFFER.price, offerId: had?.id ?? "0" }))
    .setTimeout(60)
    .build();
  tx.sign(issuer);
  const sent = await server.sendTransaction(tx);
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== "SUCCESS") throw new Error(`the offer: ${res.status}`);
  const now = await mine();
  state.stock.offer = { id: now.id, xlmEach: Number(OFFER.price), amount: now.amount, tx: sent.hash, at: new Date().toISOString() };
  save();
  console.log(`${now.amount} ${stock.code} on offer at ${OFFER.price} XLM each (offer ${now.id}): ${explorer(sent.hash)}`);
}

/** A new account buys one of the products from its vault, posts it and borrows USDC against it at
 *  the router's price; a loan past the limit is refused; half is paid back. */
async function demoProducts() {
  if (!st.pool) throw new Error("run `node blend.mjs --products` first");
  const pick = more.products.find((e) => e.symbol === "sAAPL");
  const kp = Keypair.random();
  const me = kp.publicKey();
  await friendbot(me);
  const out = { account: me, token: pick.symbol, steps: [] };
  const step = (what, hash) => {
    out.steps.push({ what, tx: hash });
    console.log(`${what}: ${explorer(hash)}`);
  };
  await buyUsdc(d, kp, 300);
  const t = new TransactionBuilder(await server.getAccount(me), { fee: "10000", networkPassphrase: d.passphrase })
    .addOperation(Operation.changeTrust({ asset: await classicAsset(BLEND.USDC) }))
    .setTimeout(60)
    .build();
  t.sign(kp);
  await server.pollTransaction((await server.sendTransaction(t)).hash, { attempts: 30 });
  const vault = await client(d, pick.vault, kp.secret());
  step(`order $200 of ${pick.symbol} from its vault`, (await send(vault, "place_buy", { user: me, usd_in: 200n * S7 })).hash);
  for (let i = 0; i < 45 && (await vault.order({ user: me })).result; i++) {
    await sleep(4000);
    if ((await vault.order_ready({ user: me })).result) await send(vault, "settle", { max: 10 }).catch(() => {});
  }
  const posted = await balance(pick.vault, me);
  if (posted === 0n) throw new Error(`the ${pick.symbol} order did not fill: is the market open and the guard giving prices?`);
  const router = await client(d, st.router);
  const price = big((await router.lastprice({ asset: { tag: "Stellar", values: [pick.vault] } })).result?.price ?? 0);
  if (price === 0n) throw new Error(`the router has no ${pick.symbol} price now`);
  out.price = Number(price) / 1e8;
  const value = (posted * price) / 100_000_000n; // dollars, 7 decimals
  const borrow = (value * 40n) / 100n; // 40% of the value: under the 50% collateral factor
  const pool = await client(d, st.pool, kp.secret());
  const lent = await send(pool, "submit", {
    from: me,
    spender: me,
    to: me,
    requests: [
      { request_type: 2, address: pick.vault, amount: posted },
      { request_type: 4, address: BLEND.USDC, amount: borrow },
    ],
  });
  step(`post ${usd(posted)} ${pick.symbol} ($${usd(value)} at the router's $${out.price.toFixed(2)}) and borrow ${usd(borrow)} USDC`, lent.hash);
  const tooMuch = await pool.submit({ from: me, spender: me, to: me, requests: [{ request_type: 4, address: BLEND.USDC, amount: (value * 20n) / 100n }] });
  out.over_borrow_refused = /Error\(Contract, #\d+\)/.exec(tooMuch.simulation?.error ?? "")?.[0];
  if (!out.over_borrow_refused) throw new Error("Blend did not refuse a loan past the limit");
  console.log(`borrowing another 20% of the value: ${out.over_borrow_refused}`);
  const repay = await send(pool, "submit", { from: me, spender: me, to: me, requests: [{ request_type: 5, address: BLEND.USDC, amount: borrow / 2n }] });
  step(`repay ${usd(borrow / 2n)} USDC`, repay.hash);
  const positions = (await pool.get_positions({ address: me })).result;
  out.positions = JSON.parse(JSON.stringify(positions, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  st.demo = { at: new Date().toISOString(), ...out };
  save();
}

if (process.argv.includes("--offer")) await offer();
else if (CASH && process.argv.includes("--demo")) throw new Error("the cash pool has no scripted loan: the app lends and borrows on it");
else if (!process.argv.includes("--demo")) await setup();
else await (PRODUCTS ? demoProducts() : SHARE ? demoShare() : STRICT ? demoStrict() : OPEN ? demoOpen() : demo());
