// A load test on Stellar testnet: five hundred accounts of ours, each sending a hundred transactions and
// more, to the live 24/5 guard and to copies of the lender and the pool that read it. Scripted, and
// nobody else's activity. What it found: docs/stress.md.
//
//   node stress.mjs            read: every account's count from the chain, the copies' books, the
//                              record's sums (no key)
//   node stress.mjs --setup    makes the accounts, their tokens, three lenders and three pools (resumes)
//   node stress.mjs --run [--rate 8] [--flying 45] [--minutes 120]   sends what is left of every account's plan (resumes)
//   node stress.mjs --record   writes deployments/stress-testnet.json from the run's log and the chain
//
// Nothing of the live app is written to: no order on its vaults, no swap in its pools, no loan on its
// lending pools. The copies run the binaries that are already on testnet, over tokens made here, and only
// the price is the live one. A transaction bids 0.0001 XLM to be included, under what the relayers and
// the app bid, so a full ledger leaves ours out before them; and while the guard refuses, nobody borrows.
// Testnet is everybody's: at more than about 8 a second the test fills the ledgers' room for contract
// calls, and whoever bids the least there is waits for it to end.
//
// Every account's plan is a hundred actions, ten rounds of ten in an order of its own:
//   4 x the price asked of a guard (one stock, three, seven, and Bitcoin of the guard over Stellar's oracles)
//   2 x a loan taken and paid back, on the lender of examples/lender
//   2 x a buy and a sale in a price-bin pool
//   2 x something that must be refused: a loan for more than the terms allow, and a trade at an impossible price
// The keys are made from one seed in tools/.stress/ (not in git).
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Account, Address, Asset, Keypair, Operation, StrKey, TransactionBuilder, contract, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { BID } from "./fee.mjs";
import { CONFIG, binOf, curve } from "./pool.mjs";
import { client, deployment, friendbot, send, serverFor } from "./stellar.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const DIR = join(here, ".stress");
const STATE = join(DIR, "state.json");
const LOG = join(DIR, "log.jsonl");
const RECORD = join(here, "../deployments/stress-testnet.json");
const D = 10_000_000n; // 7 decimals
const SCALE = 10n ** 18n; // the pool's prices
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const WALLETS = 500;
const XLM = 90; // what each account is made with
export const TICKERS = ["NVDA", "AAPL", "TSLA"];
const SEVEN = ["AAPL", "MSFT", "NVDA", "AMZN", "META", "TSLA", "GOOGL"];
const ROUND = ["ask1", "borrow", "ask3", "buy", "over", "repay", "ask7", "sell", "slip", "coin"];
const ROUNDS = 10;
/** What the contracts must answer an action that must be refused: the lender's TooMuch, the pool's Slippage. */
export const REFUSAL = { over: 102, slip: 9 };
/** What the guard answers when it has no price (12: what the pool then says). Not a failure of the load: the action waits and is sent again. */
const GUARD = new Set([4, 5, 9, 12, 19, 24]);

/** A number in [0, 1) that is always the same for the same words. */
const chance = (...of) => createHash("sha256").update(of.join(":")).digest().readUInt32BE(0) / 2 ** 32;

/** The hundred actions of one account. A loan is taken before it is paid back, in every round. */
export function plan(wallet) {
  const all = [];
  for (let r = 0; r < ROUNDS; r++) {
    const round = ROUND.map((kind) => [chance("order", wallet, r, kind), kind]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const [b, p] = [round.indexOf("borrow"), round.indexOf("repay")];
    if (p < b) [round[p], round[b]] = ["borrow", "repay"];
    all.push(...round);
  }
  return all;
}

/** `buf` with every `from` in it replaced by `to`, of the same length. Throws if there is none. */
export function swapBytes(buf, from, to) {
  const out = Buffer.from(buf);
  let n = 0;
  for (let at = out.indexOf(from); at >= 0; at = out.indexOf(from, at + from.length)) {
    to.copy(out, at);
    n++;
  }
  if (!n) throw new Error("nothing to replace");
  return out;
}

const i128 = (n) => nativeToScVal(n, { type: "i128" });
const amountBytes = (n) => Buffer.from(i128(n).toXDR("raw"));
const address = (a) => nativeToScVal(a, { type: "address" });
const keyBytes = (g) => Buffer.from(StrKey.decodeEd25519PublicKey(g));

// ---- what is kept between runs -----------------------------------------------------------------

function load() {
  if (existsSync(STATE)) return JSON.parse(readFileSync(STATE, "utf8"));
  mkdirSync(DIR, { recursive: true });
  const s = { seed: randomBytes(32).toString("hex"), done: {}, startedAt: new Date().toISOString() };
  save(s);
  return s;
}
const save = (s) => writeFileSync(STATE, JSON.stringify(s, null, 1), { mode: 0o600 });
const keyOf = (s, name) => Keypair.fromRawEd25519Seed(createHash("sha256").update(`${s.seed}:${name}`).digest());
const walletKeys = (s) => Array.from({ length: WALLETS }, (_, i) => keyOf(s, `wallet-${i}`));
const tickerOf = (i) => TICKERS[i % TICKERS.length];

// ---- the network -------------------------------------------------------------------------------

/** One JSON-RPC call. A busy endpoint is asked again; `sendTransaction` twice is one transaction. */
async function rpc(d, method, params) {
  for (let wait = 500; ; wait *= 2) {
    let why;
    try {
      const r = await fetch(d.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(20_000) });
      const body = r.ok ? await r.json() : null;
      if (body && !body.error) return body.result;
      why = body?.error?.message ?? `HTTP ${r.status}`;
    } catch (e) {
      why = String(e?.message ?? e);
    }
    counts.busy++;
    if (wait > 8000) throw new Error(`${method}: ${why}`);
    await sleep(wait);
  }
}
const counts = { busy: 0, later: 0, nudged: 0 };
const AGAIN = 15_000;

/** The sequence numbers and the XLM of accounts, two hundred to a call. Missing accounts are left out. */
async function accounts(d, ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    const keys = ids.slice(i, i + 200).map((g) => xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(g).xdrAccountId() })));
    for (const e of (await serverFor(d.rpcUrl).getLedgerEntries(...keys)).entries) {
      const a = JSON.parse(JSON.stringify(e.val, (_, v) => (typeof v === "bigint" ? String(v) : v))).account;
      out.set(a.account_id, { seq: BigInt(a.seq_num), xlm: BigInt(a.balance) });
    }
  }
  return out;
}

async function submit(d, kp, ops) {
  const server = serverFor(d.rpcUrl);
  const b = new TransactionBuilder(await server.getAccount(kp.publicKey()), { fee: BID, networkPassphrase: d.passphrase });
  for (const op of ops) b.addOperation(op);
  let tx = b.setTimeout(120).build();
  if (ops[0].body.type === "invokeHostFunction") tx = await server.prepareTransaction(tx);
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  const r = await server.pollTransaction(sent.hash, { attempts: 60 });
  if (r.status !== "SUCCESS") throw new Error(`${r.status} ${sent.hash} ${JSON.stringify(sent.errorResult ?? "")}`);
  return sent.hash;
}

// ---- setting up --------------------------------------------------------------------------------

async function setup() {
  const d = deployment();
  const s = load();
  const once = async (name, what) => {
    if (s.done[name]) return s.done[name];
    s.done[name] = (await what()) ?? true;
    save(s);
    console.log(`${new Date().toISOString().slice(11, 19)} ${name}`);
    return s.done[name];
  };
  const wallets = walletKeys(s).map((k) => k.publicKey());
  const issuer = keyOf(s, "issuer");
  const keeper = keyOf(s, "keeper");
  // Two accounts for each ticker that never send: one with a loan open, one without. Every
  // transaction of the others is made from what the network says one of these two would need.
  const probes = TICKERS.flatMap((t) => [`probe-open-${t}`, `probe-free-${t}`]);
  await once("issuer", () => friendbot(issuer.publicKey()));
  await once("keeper", () => friendbot(keeper.publicKey()));

  for (let f = 0; f * 100 < WALLETS; f++) {
    const funder = keyOf(s, `funder-${f}`);
    await once(`funder ${f}`, () => friendbot(funder.publicKey()));
    await once(`accounts ${f * 100} to ${f * 100 + 99}`, () =>
      submit(d, funder, wallets.slice(f * 100, f * 100 + 100).map((destination) => Operation.createAccount({ destination, startingBalance: String(XLM) }))));
  }
  await once("probes", () => submit(d, keeper, probes.map((p) => Operation.createAccount({ destination: keyOf(s, p).publicKey(), startingBalance: String(XLM) }))));

  const assets = Object.fromEntries(["USD", ...TICKERS].map((t) => [t, new Asset(`${t}load`, issuer.publicKey())]));
  const token = (t) => assets[t].contractId(d.passphrase);
  for (const t of Object.keys(assets)) await once(`token ${t}`, () => submit(d, issuer, [Operation.createStellarAssetContract({ asset: assets[t] })]));
  await once("keeper's lines", () => submit(d, keeper, Object.values(assets).map((asset) => Operation.changeTrust({ asset }))));
  await once("keeper's tokens", () => submit(d, issuer, Object.entries(assets).map(([t, asset]) => Operation.payment({ destination: keeper.publicKey(), asset, amount: t === "USD" ? "20000000" : "50000" }))));
  for (const p of probes) await once(`${p}'s lines`, () => submit(d, keyOf(s, p), [assets.USD, assets[p.slice(-4)]].map((asset) => Operation.changeTrust({ asset }))));
  await once("probes' tokens", () => submit(d, issuer, probes.flatMap((p) => pay(keyOf(s, p).publicKey(), p.slice(-4)))));
  function pay(destination, t) {
    return [Operation.payment({ destination, asset: assets.USD, amount: "10000" }), Operation.payment({ destination, asset: assets[t], amount: "100" })];
  }

  // The copies: the binaries of the NavFeed, the lender and the pool that testnet already has.
  const as = { fee: BID, rpcUrl: d.rpcUrl, server: serverFor(d.rpcUrl), networkPassphrase: d.passphrase, publicKey: keeper.publicKey(), signTransaction: contract.basicNodeSigner(keeper, d.passphrase).signTransaction };
  const deploy = async (args, wasmHash) => (await (await contract.Client.deploy(args, { ...as, wasmHash })).signAndSend()).result.options.contractId;
  const json = (name) => JSON.parse(readFileSync(join(here, "../deployments", name), "utf8"));
  const guard = d.contracts.guard;
  const tag = (name) => ({ tag: name, values: undefined });
  const feed = await once("feed", () => deploy({ vault: undefined, dollars: [token("USD")], guard, stocks: TICKERS.map((ticker) => ({ token: token(ticker), ticker, shares: tag("One"), unit: tag("Token") })) }, NAVFEED));
  const prices = (await (await client(d, guard)).checked_prices({ assets: TICKERS })).result;
  s.tokens = Object.fromEntries(Object.keys(assets).map((t) => [t, token(t)]));
  s.lenders ??= {};
  s.pools ??= {};
  for (const [i, t] of TICKERS.entries()) {
    s.lenders[t] = await once(`lender ${t}`, () => deploy({ terms: { guard, ticker: t, stock: token(t), dollar: token("USD"), borrow: 78n, liquidate: 80n, bonus: 5n } }, json("moments-testnet.json").lenderWasm));
    const dollars = await client(d, token("USD"), keeper.secret());
    await once(`lender ${t}'s dollars`, async () => send(await dollars.transfer({ from: keeper.publicKey(), to: s.lenders[t], amount: 1_000_000n * D })));
    // Bin 0 is the price it starts at, and it starts there.
    s.pools[t] = await once(`pool ${t}`, () => deploy({ cfg: { token_x: token(t), token_y: token("USD"), feed, clock: d.contracts.clock, ...CONFIG, base_price: prices[i] / 10n }, active: 0 }, json("pool-testnet.json").wasmHash));
    const pool = await client(d, s.pools[t], keeper.secret());
    // $20,000 a bin next to the price and less further out, thirty bins each way: 3%.
    const each = curve(30).map((w) => (BigInt(w) * 20_000n * D) / 30n);
    await once(`pool ${t}'s dollars`, async () => send(await pool.add({ user: keeper.publicKey(), offers: each.map((y, k) => ({ id: -1 - k, x: 0n, y })) })));
    await once(`pool ${t}'s tokens`, async () => send(await pool.add({ user: keeper.publicKey(), offers: each.map((y, k) => ({ id: 1 + k, x: (y * D) / (prices[i] / 10n), y: 0n })) })));
    const lender = await client(d, s.lenders[t], keyOf(s, `probe-open-${t}`).secret());
    await once(`probe-open-${t}'s loan`, async () => send(await lender.borrow({ user: keyOf(s, `probe-open-${t}`).publicKey(), shares: 1n * D, dollars: PROBE_OWED })));
  }
  save(s);

  // Each account's first transaction of its own: it opens its two trustlines. Then the issuer pays.
  if (!s.done["wallets' lines"]) {
    const engine = await start(d, s, { rate: 25 });
    await engine.run(wallets.map((_, i) => ({ i, kind: "trust" })), (job) => ({ ops: [assets.USD, assets[tickerOf(job.i)]].map((asset) => Operation.changeTrust({ asset })) }));
    s.done["wallets' lines"] = true;
    save(s);
  }
  for (let k = 0; k < WALLETS; k += 50) await once(`tokens of ${k} to ${k + 49}`, () => submit(d, issuer, wallets.slice(k, k + 50).flatMap((g, j) => pay(g, tickerOf(k + j)))));
  console.log("ready");
}
const NAVFEED = "6f8d365af9ed29c29826b43fc2034d736b9b08fa68dc9e3222b8ec73968aac30"; // NavFeed 3.0.0
const PROBE_OWED = 12_345_678n; // $1.23, an amount no plan borrows

// ---- sending -----------------------------------------------------------------------------------

/**
 * Sends jobs, at most one of an account at a time, and reads what became of them from the ledgers
 * themselves. A transaction no ledger took within its minute is dead by its own time bound: it is
 * counted as dropped and its job is sent again.
 */
async function start(d, s, { rate }) {
  const keys = walletKeys(s);
  const seq = new Map([...(await accounts(d, keys.map((k) => k.publicKey())))].map(([g, a]) => [g, a.seq]));
  const flying = new Map(); // hash -> job
  const busyWith = new Map(); // account -> hash
  const load = new Map(); // shared contract -> how many are on their way to it
  let read = (await rpc(d, "getLatestLedger")).sequence;
  let cursor = null;

  async function fly(job, made) {
    const kp = keys[job.i];
    const b = new TransactionBuilder(new Account(kp.publicKey(), String(seq.get(kp.publicKey()))), { fee: made.data ? "1000" : "200", networkPassphrase: d.passphrase });
    for (const op of made.ops) b.addOperation(op);
    if (made.data) b.setSorobanData(made.data);
    const tx = b.setTimeout(60).build();
    tx.sign(kp);
    const hash = Buffer.from(tx.hash()).toString("hex");
    Object.assign(job, { hash, sent: Date.now(), dies: Math.floor(Date.now() / 1000) + 62, shared: made.shared });
    flying.set(hash, job);
    busyWith.set(job.i, hash);
    load.set(job.shared, (load.get(job.shared) ?? 0) + 1);
    const transaction = tx.toEnvelope().toXDR("base64");
    Object.assign(job, { transaction, again: Date.now() + AGAIN });
    const r = await rpc(d, "sendTransaction", { transaction }).catch((e) => ({ status: "UNSENT", why: e.message }));
    if (r.status === "TRY_AGAIN_LATER") counts.later++;
    if (r.status === "TRY_AGAIN_LATER" || r.status === "ERROR" || r.status === "UNSENT") {
      job.turned = r.status === "ERROR" ? JSON.stringify(xdr.TransactionResult.fromXDR(r.errorResultXdr, "base64")).slice(0, 200) : r.status;
      // Not in anybody's queue, so its sequence number is still free.
      land(hash);
      return false;
    }
    return true;
  }
  /** What no ledger has taken for a while is handed in again: a node may have let it go. It is the same
   *  transaction, with one hash and one sequence number, so the network takes it once. */
  async function nudge(most) {
    const late = [...flying.values()].filter((job) => Date.now() > job.again).slice(0, most);
    await Promise.all(late.map(async (job) => {
      job.again = Date.now() + AGAIN;
      counts.nudged++;
      await rpc(d, "sendTransaction", { transaction: job.transaction }).catch(() => {});
    }));
  }
  function land(hash) {
    const job = flying.get(hash);
    flying.delete(hash);
    busyWith.delete(job.i);
    load.set(job.shared, load.get(job.shared) - 1);
    return job;
  }
  /** Every job of ours the ledgers since last time have taken, with what became of it. */
  async function landed() {
    const out = [];
    for (;;) {
      const r = await rpc(d, "getTransactions", cursor ? { pagination: { cursor, limit: 200 } } : { startLedger: read, pagination: { limit: 200 } });
      for (const t of r.transactions) {
        if (!flying.has(t.txHash)) continue;
        const job = land(t.txHash);
        const g = keys[job.i].publicKey();
        seq.set(g, seq.get(g) + 1n);
        out.push({ ...job, ledger: t.ledger, closed: Number(t.createdAt), ok: t.status === "SUCCESS", code: t.status === "SUCCESS" ? 0 : codeOf(t) });
      }
      cursor = r.cursor;
      if (r.transactions.length < 200) {
        const now = Number(r.latestLedgerCloseTimestamp);
        for (const [hash, job] of flying) if (now > job.dies) out.push({ ...land(hash), dropped: true });
        return out;
      }
    }
  }
  async function refresh(i) {
    const g = keys[i].publicKey();
    seq.set(g, (await accounts(d, [g])).get(g).seq);
  }

  /** The simple case: every job once, none of them after another. */
  async function run(jobs, make) {
    const left = [...jobs];
    let done = 0;
    while (left.length || flying.size) {
      const t0 = Date.now();
      await Promise.all(left.splice(0, rate).map(async (job) => { if (await fly(job, make(job))) return;
        if (job.turned !== "TRY_AGAIN_LATER") throw new Error(`${job.kind} of ${job.i}: ${job.turned}`);
        left.push(job);
      }));
      for (const r of await landed()) {
        if (r.ok) { done++; note(r); } else { console.log(r.kind, r.i, r.dropped ? "dropped" : r.code); left.push({ i: r.i, kind: r.kind }); }
      }
      await sleep(Math.max(0, 1000 - (Date.now() - t0)));
    }
    console.log(`${done} of ${jobs.length}`);
  }
  return { fly, landed, nudge, refresh, run, flying, busyWith, load, keys };
}

/** The contract error a failed transaction ended with, or what the network said of it. */
function codeOf(t) {
  for (const e of t.diagnosticEventsXdr ?? []) {
    const m = /"error":\{"contract":(\d+)\}/.exec(JSON.stringify(xdr.DiagnosticEvent.fromXDR(e, "base64"), (_, v) => (typeof v === "bigint" ? String(v) : v)));
    if (m) return Number(m[1]);
  }
  return /"(?:invoke_host_function|change_trust)":"?([a-z_]+)/.exec(JSON.stringify(xdr.TransactionResult.fromXDR(t.resultXdr, "base64")))?.[1] ?? "failed";
}
const note = (r) => appendFileSync(LOG, JSON.stringify({ i: r.i, n: r.n, kind: r.kind, hash: r.hash, sent: r.sent, ledger: r.ledger, closed: r.closed, ok: r.ok, code: r.code || undefined, owed: r.owed, dropped: r.dropped }) + "\n");
const log = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);

/**
 * What a call of each kind needs, asked of the network for one of the probes and refreshed all the
 * time. Another account's call reads and writes the same entries with its own key in place of the
 * probe's, so it is that answer with the key and the amount replaced, in the call, in what the account
 * authorizes and in the footprint.
 */
async function templates(d, s) {
  const server = serverFor(d.rpcUrl);
  const ask = async (who, to, fn, args, more = []) => {
    const op = Operation.invokeContractFunction({ contract: to, function: fn, args });
    const tx = new TransactionBuilder(new Account(who, "0"), { fee: "100", networkPassphrase: d.passphrase }).addOperation(op).setTimeout(0).build();
    const sim = await server.simulateTransaction(tx);
    if (sim.error) throw new Error(`${fn}: ${/Error\(Contract, #(\d+)\)/.exec(sim.error)?.[1] ?? sim.error.slice(0, 300)}`);
    const x = sim.transactionData.build().resources;
    const known = new Set([...x.footprint.readOnly, ...x.footprint.readWrite].map((k) => k.toXDR("base64")));
    const data = sim.transactionData
      .setReadWrite([...x.footprint.readWrite, ...more.filter((k) => !known.has(k.toXDR("base64")))])
      .setResources(Math.ceil(Number(x.instructions) * 1.12), Math.ceil(Number(x.diskReadBytes) * 1.2) + 500, Math.ceil(Number(x.writeBytes) * 1.2) + 500 + 1000 * more.length)
      .setResourceFee(String((BigInt(sim.minResourceFee) * 3n) / 2n))
      .build();
    return {
      who,
      shared: to,
      op: Buffer.from(Operation.invokeContractFunction({ contract: to, function: fn, args, auth: sim.result.auth }).toXDR("raw")),
      data: Buffer.from(data.toXDR("raw")),
      instructions: Number(x.instructions),
      fee: Number(sim.minResourceFee),
    };
  };
  const symbols = (list) => nativeToScVal(list, { type: "symbol" });
  const any = keyOf(s, "keeper").publicKey();
  const out = {
    ask1: await ask(any, d.contracts.guard, "checked_prices", [symbols(["NVDA"])]),
    ask3: await ask(any, d.contracts.guard, "checked_prices", [symbols(TICKERS)]),
    ask7: await ask(any, d.contracts.guard, "checked_prices", [symbols(SEVEN)]),
    coin: await ask(any, d.open.guard, "checked_prices", [symbols(["BTC"])]),
  };
  const bool = nativeToScVal(true), no = nativeToScVal(false);
  await Promise.all(TICKERS.map(async (t) => {
    const [open, free] = [`probe-open-${t}`, `probe-free-${t}`].map((p) => keyOf(s, p).publicKey());
    out[`borrow ${t}`] = await ask(free, s.lenders[t], "borrow", [address(free), i128(SHARES), i128(MARK)]);
    out[`repay ${t}`] = await ask(open, s.lenders[t], "repay", [address(open)]);
    // The pool keeps sixteen bins to an entry. Trades that land first may carry its price into the
    // next one, and a transaction may touch only what it named: name both sides.
    const { active } = (await (await client(d, s.pools[t])).info()).result;
    const near = [...new Set([-10, 0, 10].map((x) => Math.floor((active + x) / 16)))].map((c) => chunk(s.pools[t], c));
    out[`buy ${t}`] = await ask(free, s.pools[t], "swap", [address(free), bool, i128(MARK), i128(LEAST)], near);
    out[`sell ${t}`] = await ask(free, s.pools[t], "swap", [address(free), no, i128(MARK), i128(LEAST)], near);
  }));
  return out;
}
const chunk = (pool, n) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(pool).toScAddress(), key: xdr.ScVal.scvVec([nativeToScVal("Chunk", { type: "symbol" }), nativeToScVal(n, { type: "i32" })]), durability: PERSISTENT }));
const PERSISTENT = typeof xdr.ContractDataDurability.persistent === "function" ? xdr.ContractDataDurability.persistent() : xdr.ContractDataDurability.persistent;
const SHARES = 1n * D; // the collateral of a loan: one share
const MARK = 1_234_567n; // the amount in a template, replaced by the plan's
const LEAST = 7n; // the least a trade in a template accepts back
const IMPOSSIBLE = 9_000_000_000_000_000n;

/** The transaction of one action, from its template: the operation, the footprint, and what it means. */
function make(all, prices, me, job) {
  const t = tickerOf(job.i);
  const from = { over: "borrow", slip: "buy" }[job.kind] ?? job.kind;
  const tpl = all[from] ?? all[`${from} ${t}`];
  let { op, data } = tpl;
  if (!all[from]) {
    const mine = keyBytes(me);
    [op, data] = [op, data].map((b) => swapBytes(b, keyBytes(tpl.who), mine));
    const price = prices[t] / 10n; // 7 decimals
    const r = BigInt(Math.floor(chance("amount", job.i, job.n) * 1000));
    const set = (was, now) => { op = swapBytes(op, amountBytes(was), amountBytes(now)); return now; };
    if (job.kind === "borrow") job.owed = set(MARK, (price * (100n + r / 2n)) / 1000n); // 10% to 60% of the share's worth
    if (job.kind === "over") {
      // 85% to 105% of what it has posted, on top of what it owes, where 78% is the most.
      set(MARK, (price * (850n + r / 5n) * (job.shares || 1n)) / 1000n);
      set(SHARES, 0n);
    }
    if (job.kind === "repay") set(PROBE_OWED, job.owed);
    if (job.kind === "buy" || job.kind === "slip") set(MARK, 2n * D + (r * 38n * D) / 1000n); // $2 to $40
    if (job.kind === "sell") set(MARK, ((2n * D + (r * 38n * D) / 1000n) * D) / price); // the same in shares
    if (job.kind === "slip") set(LEAST, IMPOSSIBLE);
  }
  return { ops: [xdr.Operation.fromXDR(op)], data: xdr.SorobanTransactionData.fromXDR(data), shared: tpl.shared };
}

/** Every account's loan now: what it owes and the shares it has posted, in units of 7 decimals. */
async function loans(d, s) {
  const keys = walletKeys(s).map((k, i) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(s.lenders[tickerOf(i)]).toScAddress(), key: address(k.publicKey()), durability: PERSISTENT })));
  const found = new Map();
  for (let i = 0; i < keys.length; i += 200)
    for (const e of (await serverFor(d.rpcUrl).getLedgerEntries(...keys.slice(i, i + 200))).entries) {
      const text = JSON.stringify(e.val, (_, v) => (typeof v === "bigint" ? String(v) : v));
      const [owed, shares] = ["owed", "shares"].map((name) => BigInt(new RegExp(`"${name}"\\},"val":\\{"i128":"(\\d+)"`).exec(text)[1]));
      found.set(e.key.toXDR("base64"), { owed, shares });
    }
  return keys.map((k) => found.get(k.toXDR("base64")) ?? { owed: 0n, shares: 0n });
}

/** Keeps each pool's price by the feed's, as a trader who sees a difference would. */
async function level(d, s, t) {
  const kp = keyOf(s, "keeper");
  const pool = await client(d, s.pools[t], kp.secret());
  const [info, cfg] = [(await pool.info()).result, (await pool.config()).result];
  if (info.feed_price <= 0n) return;
  const target = binOf(Number(info.feed_price) / Number(SCALE), { ...CONFIG, base_price: cfg.base_price });
  if (Math.abs(target - info.active) < 3) return;
  const up = target > info.active;
  const bins = (await pool.bins({ from: Math.min(target, info.active), to: Math.max(target, info.active) })).result;
  const amount = bins.filter((b) => b.id !== target).reduce((a, b) => a + (up ? (b.x * b.price) / SCALE : (b.y * SCALE) / b.price), 0n);
  if (amount > 0n) await send(await pool.swap({ user: kp.publicKey(), buy: up, amount_in: (amount * 1003n) / 1000n, min_out: 1n }));
  console.log(`  pool ${t}: from bin ${info.active} to ${(await pool.info()).result.active}, the feed's is ${target}`);
}

async function run() {
  const d = deployment();
  const s = load();
  const opt = (name, or) => (process.argv.includes(name) ? Number(process.argv[process.argv.indexOf(name) + 1]) : or);
  const rate = opt("--rate", 8);
  const until = Date.now() + opt("--minutes", 120) * 60_000;
  // At most this many on their way to one contract that writes: a ledger runs what touches the same
  // entry one after another, so more would only wait and die.
  const room = opt("--room", 40);
  const most = opt("--flying", 45);
  const engine = await start(d, s, { rate });
  const guard = await client(d, d.contracts.guard);
  let prices, all, refusing = 0;

  // Where each account is in its plan, from the log.
  const at = Array.from({ length: WALLETS }, (_, i) => ({ i, plan: plan(i), n: 0, owed: 0n, shares: 0n, tries: 0, turn: 0 }));
  const step = (w, r) => {
    if (r.kind === "borrow") [w.owed, w.shares] = [w.owed + BigInt(r.owed), w.shares + SHARES];
    if (r.kind === "repay") [w.owed, w.shares] = [0n, 0n];
    w.n = r.n + 1;
    w.tries = 0;
  };
  const right = (r) => (REFUSAL[r.kind] ? r.code === REFUSAL[r.kind] : r.ok);
  for (const r of log()) if (r.n !== undefined && !r.dropped && right(r)) step(at[r.i], r);

  // Its loan, from the chain.
  const open = await loans(d, s);
  for (const w of at) Object.assign(w, open[w.i]);

  const look = async () => {
    const v = (await guard.verdict({ assets: SEVEN })).result;
    refusing = Number(v.reason);
    if (!refusing) {
      prices = Object.fromEntries(TICKERS.map((t) => [t, v.prices[SEVEN.indexOf(t)]]));
      all = await templates(d, s);
    }
    appendFileSync(join(DIR, "guard.jsonl"), JSON.stringify({ at: Date.now(), reason: refusing }) + "\n");
  };
  await look();
  if (process.argv.includes("--costs")) for (const [k, v] of Object.entries(all ?? {})) console.log(`  ${k.padEnd(12)} ${(v.instructions / 1e6).toFixed(1)}M instructions, ${(v.fee / 1e7).toFixed(4)} XLM`);

  let stop = false;
  process.on("SIGINT", () => (stop = true));
  process.on("SIGTERM", () => (stop = true));
  // Beside the sending: the guard's answer and fresh templates, and the pools kept by the feed.
  const beside = (async () => {
    while (!stop) {
      await sleep(20_000);
      await look().catch((e) => console.log("  look:", String(e.message).slice(0, 160)));
      if (!refusing) for (const t of TICKERS) await level(d, s, t).catch((e) => console.log("  level:", String(e.message).slice(0, 160)));
    }
  })();

  const total = { ok: 0, refused: 0, wrong: 0, dropped: 0 };
  let said = Date.now();
  let turn = 0;
  while (at.some((w) => w.n < w.plan.length) || engine.flying.size) {
    const t0 = Date.now();
    if (t0 > until) stop = true;
    if (stop && !engine.flying.size) break;
    if (!stop && all) {
      const go = [];
      // The accounts that are furthest behind first; among equals, whoever has waited longest.
      const idle = at.filter((w) => w.n < w.plan.length && !engine.busyWith.has(w.i)).sort((a, b) => a.n - b.n || a.turn - b.turn);
      const coming = new Map(engine.load);
      for (const w of idle) {
        if (go.length >= rate || go.length + engine.flying.size >= most) break;
        const kind = w.plan[w.n];
        if (refusing && !["repay", "coin"].includes(kind)) continue;
        const shared = { borrow: s.lenders, over: s.lenders, repay: s.lenders, buy: s.pools, sell: s.pools, slip: s.pools }[kind]?.[tickerOf(w.i)];
        if (shared && (coming.get(shared) ?? 0) >= room) continue;
        if (shared) coming.set(shared, (coming.get(shared) ?? 0) + 1);
        w.turn = ++turn;
        go.push({ i: w.i, n: w.n, kind, owed: w.owed, shares: w.shares / D });
      }
      await Promise.all(go.map(async (job) => {
        if (await engine.fly(job, make(all, prices, engine.keys[job.i].publicKey(), job))) return;
        // The account's number was not what we thought: ask.
        if (/bad_seq/.test(job.turned)) await engine.refresh(job.i);
        else if (job.turned !== "TRY_AGAIN_LATER") console.log(`  ${job.kind} of ${job.i}: ${job.turned}`);
      }));
    }
    await engine.nudge(10);
    for (const r of await engine.landed()) {
      if (typeof r.owed === "bigint") r.owed = String(r.owed);
      const w = at[r.i];
      note(r);
      if (r.dropped) { total.dropped++; continue; }
      if (right(r)) {
        total[r.ok ? "ok" : "refused"]++;
        step(w, r);
      } else {
        total.wrong++;
        if (!GUARD.has(r.code)) console.log(`  ${r.kind} of ${r.i} (step ${r.n}): ${r.ok ? "WENT THROUGH" : r.code} ${r.hash}`);
        if (++w.tries > 8) throw new Error(`account ${r.i} cannot get past step ${r.n}, ${r.kind}`);
      }
    }
    if (Date.now() - said > 30_000) {
      said = Date.now();
      const left = at.reduce((a, w) => a + w.plan.length - w.n, 0);
      console.log(`${new Date().toISOString().slice(11, 19)} done ${WALLETS * ROUNDS * ROUND.length - left}, left ${left} | this run: ${total.ok} ok, ${total.refused} refused as they must be, ${total.wrong} otherwise, ${total.dropped} dropped | flying ${engine.flying.size}, turned away ${counts.later}, handed in again ${counts.nudged}, rpc asked again ${counts.busy}, guard ${refusing || "ok"}`);
    }
    await sleep(Math.max(0, 1000 - (Date.now() - t0)));
  }
  stop = true;
  await beside;
  console.log("run over", JSON.stringify(total), JSON.stringify(counts));
}

// ---- counting ----------------------------------------------------------------------------------

/** What the issuer has paid out of each token, counted from its own payments in the ledgers. */
async function issued(issuer) {
  const out = {};
  let next = `https://horizon-testnet.stellar.org/accounts/${issuer}/payments?limit=200`;
  for (;;) {
    const res = await fetch(next, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`Horizon answered ${res.status}`);
    const page = await res.json();
    if (!page._embedded.records.length) return out;
    for (const o of page._embedded.records) {
      if (o.type !== "payment" || o.asset_type === "native") continue;
      // "10000.0000000": seven places, so the number without its point is the raw amount.
      out[o.asset_code] = (out[o.asset_code] ?? 0n) + (o.from === issuer ? 1n : -1n) * BigInt(o.amount.replace(".", ""));
    }
    next = page._links.next.href;
  }
}

/** What the copies hold against what their books say, and what every account still owes. All of it public. */
async function books(d, r) {
  const bad = [];
  const server = serverFor(d.rpcUrl);
  const issuer = r.accounts.issuer;
  const held = {};
  const everyone = [...r.accounts.wallets.map((g, i) => [g, tickerOf(i)]), ...r.accounts.probes, [r.accounts.keeper, null]];
  // Every token there is, wherever it is: the trustlines, the lenders and the pools.
  const lines = everyone.flatMap(([g, t]) => ["USD", ...(t ? [t] : TICKERS)].map((code) => [g, code]));
  for (let i = 0; i < lines.length; i += 200) {
    const keys = lines.slice(i, i + 200).map(([g, code]) => xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId: Keypair.fromPublicKey(g).xdrAccountId(), asset: new Asset(`${code}load`, issuer).toTrustLineXDRObject() })));
    for (const e of (await server.getLedgerEntries(...keys)).entries) {
      const l = JSON.parse(JSON.stringify(e.val, (_, v) => (typeof v === "bigint" ? String(v) : v))).trustline;
      const code = l.asset.credit_alphanum4?.asset_code ?? l.asset.credit_alphanum12.asset_code;
      held[code] = (held[code] ?? 0n) + BigInt(l.balance);
    }
  }
  const out = {};
  for (const t of TICKERS) {
    const [stock, dollar] = [await client(d, r.tokens[t]), await client(d, r.tokens.USD)];
    const of = async (token, id) => BigInt((await token.balance({ id })).result);
    const [ls, ld, px, py] = [await of(stock, r.lenders[t]), await of(dollar, r.lenders[t]), await of(stock, r.pools[t]), await of(dollar, r.pools[t])];
    const info = (await (await client(d, r.pools[t])).info()).result;
    held[`${t}load`] = (held[`${t}load`] ?? 0n) + ls + px;
    held.USDload = (held.USDload ?? 0n) + ld + py;
    out[t] = { lenderShares: ls, lenderDollars: ld, poolShares: px, poolDollars: py };
    if (info.x !== px || info.y !== py) bad.push(`pool ${t} holds ${px} and ${py}, its books say ${info.x} and ${info.y}`);
    // The one loan still open is the probe's.
    if (ls !== SHARES || ld !== 1_000_000n * D - PROBE_OWED) bad.push(`lender ${t} holds ${ls} shares and ${ld} dollars`);
  }
  const paid = await issued(issuer);
  for (const [code, n] of Object.entries(held)) if (n !== paid[code]) bad.push(`${code}: ${n} found, ${paid[code]} issued`);
  return { bad, out, held };
}

/** How many transactions of its own each account has had in a ledger, and the XLM they cost it. */
async function sentBy(d, r) {
  const now = await accounts(d, r.accounts.wallets);
  return {
    // An account's sequence number starts at the number of the ledger that made it, times 2^32.
    sent: r.accounts.wallets.map((g) => Number((now.get(g)?.seq ?? 0n) & 0xffffffffn)),
    spent: r.accounts.wallets.reduce((a, g) => a + XLM - Number(now.get(g)?.xlm ?? 0n) / 1e7, 0),
  };
}

const at = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];

async function record() {
  const d = deployment();
  const s = load();
  const rows = log();
  const taken = rows.filter((r) => !r.dropped);
  const right = (r) => (REFUSAL[r.kind] ? r.code === REFUSAL[r.kind] : r.ok);
  const by = (list, f) => list.reduce((a, r) => ((a[f(r)] = (a[f(r)] ?? 0) + 1), a), {});
  const waits = taken.map((r) => Math.max(0, r.closed - r.sent / 1000)).sort((a, b) => a - b);
  const ledgers = by(taken, (r) => r.ledger);
  const most = Object.entries(ledgers).sort((a, b) => b[1] - a[1])[0];
  const example = Object.fromEntries([...ROUND, "trust"].map((k) => [k, taken.filter((r) => r.kind === k && right(r)).at(-1)?.hash]));
  const r = {
    network: "testnet",
    scripted: true,
    ranAt: { first: new Date(Math.min(...rows.map((x) => x.sent))).toISOString(), last: new Date(Math.max(...taken.map((x) => x.closed)) * 1000).toISOString() },
    guard: d.contracts.guard,
    openGuard: d.open.guard,
    feed: s.done.feed,
    tokens: s.tokens,
    lenders: s.lenders,
    pools: s.pools,
    sums: {
      transactions: taken.length,
      dropped: rows.length - taken.length,
      asPlanned: taken.filter(right).length,
      succeeded: taken.filter((x) => x.ok).length,
      refusedAsTheyMust: taken.filter((x) => REFUSAL[x.kind] && right(x)).length,
      wentThroughThoughTheyMustNot: taken.filter((x) => REFUSAL[x.kind] && x.ok).length,
      otherwise: by(taken.filter((x) => !right(x)), (x) => `${x.kind} ${x.ok ? "ok" : x.code}`),
      byKind: by(taken, (x) => x.kind),
      ledgers: Object.keys(ledgers).length,
      mostInOneLedger: { ledger: Number(most[0]), transactions: most[1] },
      secondsToLedger: { median: Math.round(at(waits, 0.5) * 10) / 10, p95: Math.round(at(waits, 0.95) * 10) / 10, p99: Math.round(at(waits, 0.99) * 10) / 10, most: Math.round(waits.at(-1) * 10) / 10 },
    },
    examples: example,
    accounts: { issuer: keyOf(s, "issuer").publicKey(), keeper: keyOf(s, "keeper").publicKey(), probes: TICKERS.flatMap((t) => [[keyOf(s, `probe-open-${t}`).publicKey(), t], [keyOf(s, `probe-free-${t}`).publicKey(), t]]), wallets: walletKeys(s).map((k) => k.publicKey()) },
  };
  const { sent, spent } = await sentBy(d, r);
  r.sums.perAccount = { least: Math.min(...sent), most: Math.max(...sent), total: sent.reduce((a, b) => a + b, 0) };
  r.sums.xlmSpent = Math.round(spent * 100) / 100;
  writeFileSync(RECORD, JSON.stringify(r, null, 1) + "\n");
  console.log(JSON.stringify(r.sums, null, 1));
}

async function check() {
  if (!existsSync(RECORD)) return console.log("no run recorded yet");
  const d = deployment();
  const r = JSON.parse(readFileSync(RECORD, "utf8"));
  const { sent } = await sentBy(d, r);
  const few = sent.filter((n) => n < 100).length;
  console.log(`${few ? "BAD" : "ok "} ${sent.length} accounts, ${sent.reduce((a, b) => a + b, 0)} transactions in the ledgers, by their sequence numbers; the fewest of one account ${Math.min(...sent)}`);
  const { bad } = await books(d, r);
  for (const b of bad) console.log(`BAD ${b}`);
  if (!bad.length) console.log("ok  every token issued is accounted for, each pool holds what its books say, and no loan of the run is open");
  if (few || bad.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const has = (x) => process.argv.includes(x);
  await (has("--setup") ? setup() : has("--run") ? run() : has("--record") ? record() : check());
}
