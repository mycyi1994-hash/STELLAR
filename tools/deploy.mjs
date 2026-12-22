// Builds the contracts and deploys Orbit7 to Stellar testnet with the stellar CLI: the market clock,
// the two signed Chainlink feeds, the Binance witness, the price guard (24/5, and one for regular
// hours only), the sMAG7 vault, the bundle, a guard on four stages for the replay of past moments,
// and the same guard over the three oracles Stellar already has. Writes deployments/testnet.json.
//
//   node deploy.mjs [--admin <identity>] [--keep clock,primaryFeed,...]
//                   [--primary G… --check G… --witness G…]
//   node deploy.mjs --start [--lp <USDC>] [--wait-live <minutes>]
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
// Reflector's oracle of external exchange rates on testnet, updated every 5 minutes.
const REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
// The oracles that already live on Stellar testnet, and where each keeps the four prices they share.
// Chainlink's ids are its data ids (docs.chain.link/data-feeds/stellar), padded to 32 bytes.
const ORACLES = {
  chainlink: { name: "Chainlink Data Feeds on Stellar", id: "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4", kind: "Chainlink" },
  redstone: { name: "RedStone on Stellar", id: "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3", kind: "RedStone" },
  reflector: { name: "Reflector, external exchanges (SEP-40)", id: REFLECTOR, kind: "Sep40" },
};
const CHAINLINK_IDS = { XLM: "017be2f55a000332", BTC: "01a0b4d920000332", ETH: "01d585327c000332", USDC: "01a80ff216000332" };
const CRYPTO = Object.keys(CHAINLINK_IDS);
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
  const lookup = { Chainlink: (s) => CHAINLINK_IDS[s].padEnd(64, "0"), RedStone: (s) => s, Sep40: (s) => s };
  here("clock", "always");
  // A day and two hours: Chainlink's feeds here are renewed at least once a day.
  const OPEN_MAX_AGE = 93600;
  for (const [name, o] of Object.entries(ORACLES)) {
    const feeds = CRYPTO.map((asset) => ({ asset, lookup: { [o.kind]: lookup[o.kind](asset) } }));
    // Past that age an adapter gives no price at all: an oracle that stopped must not hold the others back.
    here(name, "oracle", { source: o.name, oracle: o.id, feeds, max_age: String(OPEN_MAX_AGE) });
  }
  const openRules = { ...rules, signed_max_age: OPEN_MAX_AGE, max_still: OPEN_MAX_AGE, dollar: "Unchecked", watchers: [] };
  const openGuard = { clock: open.clock, primary: open.chainlink, check: open.redstone, witness: open.reflector, ...openRules };
  here("guard", "guard", { cfg: openGuard });

  const record = {
    network: "testnet", ...net, deployedAt: new Date().toISOString(), eventsFrom, admin, keys: KEYS, usdc: USDC, contracts, replay, guard, strict, config,
    open: { ...open, assets: CRYPTO, oracles: Object.fromEntries(Object.entries(ORACLES).map(([k, o]) => [k, o.id])), rules: openGuard },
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

await (process.argv.includes("--start") ? start() : deploy());
