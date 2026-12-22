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
//
// What a Blend pool needs before it lends: a backstop of BLND:USDC LP tokens large enough that
// blnd^4 * usdc >= 100k^5 (Blend's threshold). Blend's testnet faucet gives 5,000 BLND and 1,000
// USDC per account, so helper accounts collect it for the pool admin, who joins Blend's comet pool
// and deposits the LP tokens in Blend's backstop. Keys: the CLI identity `orbit7-blend` (admin);
// helper and demo keys in tools/.blend/ (gitignored, testnet only).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { Asset, Keypair, Networks, Operation, Transaction, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { Orbit7, SYMBOLS } from "../sdk/src/index.ts";
import { buyUsdc, client, deployment, explorer, friendbot, pad } from "./stellar.mjs";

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

const d = deployment();
const server = new rpc.Server(d.rpcUrl);
const dir = new URL("./.blend/", import.meta.url);
const stateFile = new URL("../deployments/blend-testnet.json", import.meta.url);
mkdirSync(dir, { recursive: true });
let state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
// A pool belongs to one vault: after a vault redeploy, start a new pool and keep the old one's ids.
if (state.vault && state.vault !== d.contracts.vault && !process.argv.includes("--demo")) {
  const { vault, navfeed, pool, stock, previous = [] } = state;
  state = { previous: pool ? [...previous, { vault, navfeed, pool }] : previous, stock };
}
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

async function setup() {
  const admin = cliKey("orbit7-blend");
  const A = admin.publicKey();
  const sign = (id) => client(d, id, admin.secret());
  state.admin = A;
  state.blend = BLEND;
  state.vault = d.contracts.vault;
  // The stand-in for an issuer's stock token: one test unit counts as one AAPL share.
  if (!state.stock) {
    const issuer = localKey("stock-issuer.json");
    await friendbot(issuer.publicKey()).catch(() => {});
    const asset = new Asset(STOCK.code, issuer.publicKey());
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
    state.stock = { ...STOCK, issuer: issuer.publicKey(), token, deploy: sent.hash, note: "issued by tools/blend.mjs for this test; not a real security and not backed by one" };
    save();
  }
  // NavFeed prices this vault's sMAG7 and the test stock for Blend, and both testnet USDCs at $1.
  state.navfeed ??=
    process.env.NAVFEED_ID ||
    execFileSync(
      "stellar",
      ["contract", "deploy", "--wasm", "target/wasm32v1-none/release/orbit7_navfeed.wasm", "--source", "orbit7-blend",
        "--network", "testnet", "--", "--vault", JSON.stringify(d.contracts.vault), "--dollars", JSON.stringify([BLEND.USDC, d.contracts.usd]),
        "--guard", d.contracts.guard, "--stocks", JSON.stringify([{ token: state.stock.token, ticker: STOCK.ticker, shares: "One" }])],
      { cwd: new URL("..", import.meta.url).pathname, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
    ).trim();
  save();

  if (!state.backstopDeposit) await collect(admin);

  // 1. BLND:USDC LP tokens from Blend's comet pool.
  const comet = await sign(BLEND.comet);
  let lp = await balance(BLEND.comet, A);
  if (!state.backstopDeposit && lp < LP_TARGET) {
    const tokens = (await comet.get_tokens()).result;
    const max = tokens.map((t) => (t === BLEND.BLND ? 190_000n * S7 : 15_000n * S7));
    const r = await send(comet, "join_pool", { pool_amount_out: LP_TARGET - lp, max_amounts_in: max, user: A });
    state.cometJoin = r.hash;
    save();
    lp = await balance(BLEND.comet, A);
  }
  console.log(`LP tokens: ${usd(lp)}`);

  // 2. The pool, from Blend's factory, priced by NavFeed.
  if (!state.pool) {
    const factory = await sign(BLEND.factory);
    const r = await send(factory, "deploy", {
      admin: A,
      name: "Orbit7 sMAG7",
      salt: Buffer.from(Keypair.random().rawPublicKey()),
      oracle: state.navfeed,
      backstop_take_rate: 1_000_000, // 10% of interest to the backstop
      max_positions: 4,
      min_collateral: 0n,
    });
    state.pool = r.result;
    state.poolDeploy = r.hash;
    save();
  }
  console.log(`pool ${state.pool}`);
  const pool = await sign(state.pool);

  // 3. Reserves: sMAG7 and the test stock are collateral only (each counts at 50% of its value); USDC
  // can be borrowed.
  const reserves = [
    [d.contracts.vault, { index: 0, decimals: 7, c_factor: 5_000_000, l_factor: 0, util: 5_000_000, max_util: 9_000_000, r_base: 1_000, r_one: 0, r_two: 0, r_three: 0, reactivity: 0, supply_cap: 1_000_000n * S7, enabled: true }],
    [BLEND.USDC, { index: 1, decimals: 7, c_factor: 0, l_factor: 9_500_000, util: 8_000_000, max_util: 9_500_000, r_base: 5_000, r_one: 400_000, r_two: 2_000_000, r_three: 10_000_000, reactivity: 20, supply_cap: 10_000_000n * S7, enabled: true }],
    [state.stock.token, { index: 2, decimals: 7, c_factor: 5_000_000, l_factor: 0, util: 5_000_000, max_util: 9_000_000, r_base: 1_000, r_one: 0, r_two: 0, r_three: 0, reactivity: 0, supply_cap: 10_000n * S7, enabled: true }],
  ];
  state.reserves ??= {};
  for (const [asset, metadata] of reserves) {
    if (state.reserves[asset]) continue;
    const q = await send(pool, "queue_set_reserve", { asset, metadata });
    const s = await send(pool, "set_reserve", { asset });
    state.reserves[asset] = { queue: q.hash, set: s.hash, ...metadata, supply_cap: String(metadata.supply_cap) };
    save();
  }

  // 4. Backstop deposit, then the admin turns the pool on.
  if (!state.backstopDeposit) {
    const backstop = await sign(BLEND.backstop);
    const r = await send(backstop, "deposit", { from: A, pool_address: state.pool, amount: lp });
    state.backstopDeposit = r.hash;
    save();
  }
  const bs = (await (await client(d, BLEND.backstop)).pool_data({ pool: state.pool })).result;
  const b = big(bs.blnd) / S7;
  const u = big(bs.usdc) / S7;
  const threshold = Number((b ** 4n * u * 10_000n) / 10n ** 25n) / 100; // % of Blend's threshold
  console.log(`backstop: ${usd(bs.blnd)} BLND + ${usd(bs.usdc)} USDC = ${threshold}% of the threshold`);
  state.backstop = { blnd: String(bs.blnd), usdc: String(bs.usdc), threshold_pct: threshold };
  if (!state.activate) {
    const r = await send(pool, "set_status", { pool_status: 0 });
    state.activate = r.hash;
    save();
  }

  // 5. USDC for borrowers.
  if (!state.supply) {
    const r = await send(pool, "submit", {
      from: A,
      spender: A,
      to: A,
      requests: [{ request_type: 0, address: BLEND.USDC, amount: SUPPLY_USDC }],
    });
    state.supply = r.hash;
    save();
  }
  const cfg = (await pool.get_config()).result;
  console.log(`pool status ${cfg.status}; ${usd(SUPPLY_USDC)} USDC to lend`);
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
  const kp = localKey("demo.json");
  const me = kp.publicKey();
  const sign = (id) => client(d, id, kp.secret());
  await friendbot(me).catch(() => {});
  const vault = await sign(d.contracts.vault);
  const out = { account: me, steps: [] };
  const step = (what, hash) => {
    out.steps.push({ what, tx: hash });
    console.log(`${what}: ${explorer(hash)}`);
  };

  let shares = await balance(d.contracts.vault, me);
  if (shares === 0n) {
    if (!(await vault.order({ user: me })).result) {
      step("buy USDC on the DEX", await buyUsdc(d, kp, 250));
      step("order $200 of sMAG7", (await send(vault, "place_buy", { user: me, usd_in: 200n * S7 })).hash);
    }
    for (let i = 0; i < 40 && shares === 0n; i++) {
      await sleep(10_000);
      const ready = (await vault.settle({ max: 10 })).result;
      if (ready > 0) step("fill", (await send(vault, "settle", { max: 10 })).hash);
      shares = await balance(d.contracts.vault, me);
    }
    if (shares === 0n) throw new Error("the order did not fill (market closed or prices held?)");
  }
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
  out.over_borrow_refused = /Error\(Contract, #\d+\)/.exec(tooMuch.simulation?.error ?? "")?.[0] ?? "accepted?";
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

if (process.argv.includes("--demo")) await demo();
else await setup();
