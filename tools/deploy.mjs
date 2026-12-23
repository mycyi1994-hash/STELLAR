// Builds the contracts and deploys Orbit7 to Stellar testnet with the stellar CLI: the market clock,
// the two signed Chainlink feeds, the Binance witness, the price guard (24/5, and one for regular
// hours only), the sMAG7 vault, the bundle, a guard on four stages for the replay of past moments,
// and the same guard over the three oracles Stellar already has. Writes deployments/testnet.json.
//
//   node deploy.mjs [--admin <identity>] [--keep clock,primaryFeed,...]
//                   [--primary G… --check G… --witness G…]
//   node deploy.mjs --start [--lp <USDC>] [--wait-live <minutes>]
//   node deploy.mjs --open    only the guard over Stellar's own oracles, again, from the code that is
//                             on chain already: a new adapter where its age limit changed, then a
//                             new guard over the three. The rest of the record stays as it is.
//
// The first run deploys and posts each stock's last two signed rounds. Then the record has to reach
// the posters: commit and push it, and relayer.yml starts them on the new contracts. The second run
// waits for them, starts the index at 100 and gives the vault its first USDC.
//
// Only the vault has an admin. The feeds take a price from anyone if Chainlink's nodes signed it; two
// keys may say that it is still the newest (`watchers`); one key posts the witness. The secrets of
// those three keys exist only in GitHub Actions. Nobody can change the guard.
//
// --keep reuses contracts of the present record, by their names in it. A new clock, feed or witness
// needs a new guard, and a new guard needs a new vault.
//
// --primary, --check and --witness name the keys of your own posters instead of ours
// (docs/run-your-own.md).
//
// Identities are stellar CLI keys; a missing one is generated and funded by Friendbot. Secrets stay in
// the CLI's keystore and are never printed.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { BINANCE_NAME, FLOOR_USD } from "./binance.mjs";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { nodesOf } from "./nodes.mjs";
import { AGES, CRYPTO, ORACLES, REFLECTOR, adapterArgs, openAges } from "./oracles.mjs";
import { round, signedReport, toContract } from "../sdk/src/reports.mjs";
import { buyUsdc, client, send } from "./stellar.mjs";

const arg = (name, d) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const ADMIN = arg("admin", "orbit7-admin");
const LP = Number(arg("lp", "20000"));
const WAIT_LIVE = Number(arg("wait-live", "20"));
const NET = ["--network", "testnet"];
const root = new URL("..", import.meta.url).pathname;
const file = new URL("../deployments/testnet.json", import.meta.url);
const net = { rpcUrl: "https://soroban-testnet.stellar.org", passphrase: "Test SDF Network ; September 2015" };
// Circle's USDC on Stellar testnet and its Stellar Asset Contract.
const USDC = { code: "USDC", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" };
const USDC_CONTRACT = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
// The public keys of the three secrets in GitHub Actions.
const KEYS = {
  primary: arg("primary", "GAEEJR2KCZQXVJFU2XBA7GDR2ZAPEIUYE23VS6SOSS56D7USOWB5XR6U"),
  check: arg("check", "GB2C5VQHP76TDPLCDLC6HIQMKVMZQGKJKRJLB64OVEUP6XLQLCVAMB2L"),
  witness: arg("witness", "GC36OAMELRN4IEWHWCVBTWZLMV7JVVICVOPIVA36GRLPJKP3XTBFITRO"),
};

const stellar = (args, opts = {}) =>
  (execFileSync("stellar", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...opts }) ?? "").trim();
function identity(name) {
  try {
    return stellar(["keys", "address", name], { stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    stellar(["keys", "generate", name, ...NET, "--fund"]);
    return stellar(["keys", "address", name]);
  }
}
const admin = identity(ADMIN);
const secret = () => stellar(["keys", "secret", ADMIN]);

async function deploy() {
  // Unoptimized, as `npm run build:deployed` rebuilds them, so `npm run verify` can match the code.
  console.log("building");
  stellar(["contract", "build", "--locked", "--optimize=false"], { stdio: ["ignore", "ignore", "inherit"] });
  const old = JSON.parse(readFileSync(file, "utf8"));
  const keep = new Set((arg("keep") ?? "").split(",").filter(Boolean));
  const latest = await fetch(net.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }),
  });
  // The app reads its activity from events; none of this deployment's are older than this ledger.
  const eventsFrom = keep.has("vault") ? old.eventsFrom : (await latest.json()).result.sequence;

  const contracts = { usd: USDC_CONTRACT };
  const put = (name, wasm, args = {}, record = contracts, before = old.contracts) => {
    const id = keep.has(name) && before[name]
      ? before[name]
      : stellar([
          "contract", "deploy", "--wasm", `target/wasm32v1-none/release/orbit7_${wasm}.wasm`, "--source", ADMIN, ...NET, "--",
          ...Object.entries(args).flatMap(([k, v]) => [`--${k}`, typeof v === "string" ? v : JSON.stringify(v)]),
        ]);
    if (!id) throw new Error(`--keep ${name}: the record has none`);
    console.log(`${name.padEnd(12)} ${id}${keep.has(name) ? "  (kept)" : ""}`);
    record[name] = id;
    return id;
  };
  const feeds = async (source) =>
    Promise.all(
      SOURCES[source].feeds.map(async (f) => {
        return { asset: f.symbol, nodes: await nodesOf(source, f.feed) };
      }),
    );
  const watchers = [KEYS.primary, KEYS.check];

  put("clock", "clock");
  put("primaryFeed", "signed", keep.has("primaryFeed") ? {} : { source: SOURCES.index.name, feeds: await feeds("index"), watchers });
  put("checkFeed", "signed", keep.has("checkFeed") ? {} : { source: SOURCES.check.name, feeds: await feeds("check"), watchers });
  put("witness", "witness", { poster: KEYS.witness, source: BINANCE_NAME, assets: SYMBOLS, floor: String(BigInt(FLOOR_USD) * 100_000_000n) });
  // docs/contracts.md gives the measurement behind each number.
  const rules = {
    witness_alone: true,
    max_gap_bps: 100,
    max_spread_bps: 200,
    max_age: 300,
    signed_max_age: 93600,
    witness_max_age: 3600,
    max_still: 43200,
    dollar: { Checked: { oracle: REFLECTOR, asset: USDC.code, max_depeg_bps: 200, max_age: 3600 } },
    // Who may announce a split ratio. It counts only once both signed prices show it.
    watchers,
  };
  const guard = { clock: contracts.clock, primary: contracts.primaryFeed, check: contracts.checkFeed, witness: contracts.witness, ...rules };
  put("guard", "guard", { cfg: guard });
  // The same sources for a lender that wants no unsigned word to let a price through: two signed
  // prices must agree, so there are prices in regular New York hours only.
  const strict = { ...guard, witness_alone: false };
  put("strictGuard", "guard", { cfg: strict });
  const config = {
    admin,
    usd: USDC_CONTRACT,
    guard: contracts.guard,
    components: SYMBOLS,
    launch_nav: "10000000000",
    fee_bps: 30,
    fill_delay: 20,
    max_trade: "10000000000",
    cap_bps: 8000,
    rebalance_interval: 2592000,
    name: "Orbit7 MAG7 Index",
    symbol: "sMAG7",
  };
  put("vault", "index", { cfg: config });
  put("bundle", "bundle");

  // The replay: the same guard code and rules, reading four stages. No dollar check: Reflector says
  // what a dollar is worth now, not then.
  const replay = {};
  const stage = (name, wasm, args) => put(name, wasm, args, replay, old.replay ?? {});
  for (const name of ["clockStage", "primaryStage", "checkStage", "witnessStage"]) stage(name, "stage");
  stage("replayGuard", "guard", {
    cfg: { clock: replay.clockStage, primary: replay.primaryStage, check: replay.checkStage, witness: replay.witnessStage, ...rules, dollar: "Unchecked", watchers: [] },
  });
  stage("replay", "replay", {
    cast: {
      clock: contracts.clock,
      primary_feed: contracts.primaryFeed,
      check_feed: contracts.checkFeed,
      clock_stage: replay.clockStage,
      primary_stage: replay.primaryStage,
      check_stage: replay.checkStage,
      witness_stage: replay.witnessStage,
      guard: replay.replayGuard,
    },
  });


  // The guard's code again, over oracles that are on Stellar already: no key and no poster of ours.
  // Chainlink's price or RedStone's, if another of the three agrees. These markets never close.
  const open = {};
  const here = (name, wasm, args) => put(name, wasm, args, open, old.open ?? {});
  here("clock", "always");
  // Each adapter with its own oracle's age limit (tools/oracles.mjs).
  for (const name of Object.keys(ORACLES)) here(name, "oracle", adapterArgs(name));
  const openGuard = openConfig(open, rules);
  here("guard", "guard", { cfg: openGuard });

  const record = {
    network: "testnet", ...net, deployedAt: new Date().toISOString(), eventsFrom, admin, keys: KEYS, usdc: USDC, contracts, replay, guard, strict, config,
    open: { ...open, assets: CRYPTO, oracles: ORACLE_IDS, ages: AGES, rules: openGuard },
  };
  writeFileSync(file, JSON.stringify(record, null, 2) + "\n");

  // Two rounds, so that the feed has seen a price change and the guard can tell that it is trading.
  for (const [name, source] of [["primaryFeed", "index"], ["checkFeed", "check"]]) {
    if (keep.has(name)) continue;
    const feed = await client(net, contracts[name], secret());
    const reports = await Promise.all(
      SOURCES[source].feeds.map(async (f) => {
        const newest = await round(source, f.feed);
        const before = await round(source, f.feed, newest.round - 1n);
        return [before, newest].reduce(async (all, r) => [...(await all), toContract(f.symbol, await signedReport(source, f.feed, r))], []);
      }),
    );
    // Seven reports take a sixth of what a transaction may compute.
    for (const i of [0, 1]) console.log(`${name}: posted ${reports.length} signed reports  ${await send(await feed.post({ reports: reports.map((r) => r[i]) }))}`);
  }
  console.log(`\nwrote ${file.pathname}. Commit and push it so the posters start, then: node deploy.mjs --start`);
}

const ORACLE_IDS = Object.fromEntries(Object.entries(ORACLES).map(([k, o]) => [k, o.id]));
/** The rules of the guard over the adapters in `open`: the stock guard's, with these sources' ages,
 *  no dollar check and nobody who may announce a split. */
function openConfig(open, rules) {
  return { clock: open.clock, primary: open.chainlink, check: open.redstone, witness: open.reflector, ...rules, ...openAges(), dollar: "Unchecked", watchers: [] };
}

/** Only the guard over Stellar's own oracles, from code that is on chain already. */
async function openOnly() {
  const old = JSON.parse(readFileSync(file, "utf8"));
  const registry = JSON.parse(readFileSync(new URL("../deployments/registry-testnet.json", import.meta.url), "utf8"));
  const hash = (name) => registry.wasms[name][0].hash;
  const was = old.open;
  // An adapter the record has with the same oracle and the same limit stays; so does the clock.
  const before = (name) => was.ages?.[name] ?? was.rules.signed_max_age;
  const open = { clock: was.clock };
  for (const [name, o] of Object.entries(ORACLES)) {
    if (was[name] && was.oracles[name] === o.id && before(name) === o.maxAge) {
      open[name] = was[name];
      console.log(`${name.padEnd(10)} ${open[name]}  (kept: ${o.maxAge / 3600} h)`);
      continue;
    }
    const args = Object.entries(adapterArgs(name)).flatMap(([k, v]) => [`--${k}`, typeof v === "string" ? v : JSON.stringify(v)]);
    open[name] = stellar(["contract", "deploy", "--wasm-hash", hash("orbit7-oracle-adapter"), "--source", ADMIN, ...NET, "--", ...args]);
    console.log(`${name.padEnd(10)} ${open[name]}  (${before(name) / 3600} h before, ${o.maxAge / 3600} h now)`);
  }
  // The rules the present guard has, with the ages that go with these adapters.
  const { clock: _c, primary: _p, check: _k, witness: _w, ...rules } = was.rules;
  const cfg = openConfig(open, rules);
  if (JSON.stringify(cfg) === JSON.stringify(was.rules)) return console.log("nothing changed: the guard stays");
  open.guard = stellar(["contract", "deploy", "--wasm-hash", hash("orbit7-guard"), "--source", ADMIN, ...NET, "--", "--cfg", JSON.stringify(cfg)]);
  console.log(`guard      ${open.guard}`);
  const { previous = [], ...last } = was;
  const record = {
    ...old,
    open: {
      ...open,
      assets: CRYPTO,
      oracles: ORACLE_IDS,
      ages: AGES,
      rules: cfg,
      deployedAt: new Date().toISOString(),
      // What it replaced: still on chain, read by nothing of ours.
      previous: [...previous, { guard: last.guard, chainlink: last.chainlink, redstone: last.redstone, reflector: last.reflector, ages: Object.fromEntries(Object.keys(ORACLES).map((k) => [k, before(k)])), until: new Date().toISOString() }],
    },
  };
  writeFileSync(file, JSON.stringify(record, null, 2) + "\n");
  console.log(`\nwrote ${file.pathname}. Then: node blend.mjs --open (a pool's oracle is fixed when the pool is made)`);
}

async function start() {
  const d = JSON.parse(readFileSync(file, "utf8"));
  const vault = await client(d, d.contracts.vault, secret());
  const guard = await client(d, d.contracts.guard);
  for (const end = Date.now() + WAIT_LIVE * 60_000; ; ) {
    const { reason } = (await guard.verdict({ assets: SYMBOLS })).result;
    if (reason === 0) break;
    if (Date.now() > end) throw new Error(`the guard still refuses prices (${reason}) after ${WAIT_LIVE} minutes: are the posters running, and is the market open?`);
    console.log(`waiting for prices (the guard says ${reason})`);
    await new Promise((r) => setTimeout(r, 20_000));
  }
  if (!Number((await vault.pool()).result.last_rebalance)) console.log(`started the index at 100  ${await send(await vault.start())}`);
  const want = BigInt(LP) * 10_000_000n;
  const held = BigInt((await (await client(d, d.contracts.usd)).balance({ id: admin })).result);
  if (held < want) {
    const dollars = Number((want - held) / 10_000_000n) + 1;
    console.log(`buying ${dollars} USDC on the Stellar DEX  ${await buyUsdc(d, Keypair.fromSecret(secret()), dollars)}`);
  }
  console.log(`gave the vault ${LP} USDC  ${await send(await vault.lp_deposit({ user: admin, usd_in: want }))}`);
}

await (process.argv.includes("--start") ? start() : process.argv.includes("--open") ? openOnly() : deploy());
