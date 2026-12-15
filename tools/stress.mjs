// Stress test of the live testnet deployment: scripted wallets trading against the vault.
//
// This is a load test, not usage. The wallets are created here, funded by Friendbot, buy Circle's
// testnet USDC on the Stellar DEX, then place and cancel orders, settle, move sMAG7 and USDC between
// each other and use the LP pool, all through the same public contract calls the app makes. Every
// wallet address is written to deployments/stress-testnet.json so the app and any count of users
// leave them out.
//
// It is polite to the shared testnet and to real users of the vault: sends are rate-limited, and the
// wallets never hold more than OPEN_LIMIT of the vault's 50 order slots.
//
//   node stress.mjs --wallets 100 --tx 20000 [--rate 5]   run (resumes from tools/.stress/)
//   node stress.mjs --unwind                               sell every share, withdraw every LP share
//   node stress.mjs --report                               write deployments/stress-testnet.json
//
// Keys live in tools/.stress/keys.json (gitignored, testnet only); every attempt is appended to
// tools/.stress/log.jsonl.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  Account,
  Address,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { buyUsdc, deployment, friendbot } from "./stellar.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const WALLETS = Number(opt("wallets", 100));
const TARGET = Number(opt("tx", 20000));
const RATE = Number(opt("rate", 5)); // sends per second, all wallets together
const OPEN_LIMIT = 30; // of the vault's MAX_OPEN_ORDERS = 50: the rest stay free for real users
const USDC_EACH = 300;
const USD = 10_000_000n; // USDC has 7 decimals
const SHARE = 10_000_000n; // sMAG7 has 7 decimals

const d = deployment();
const server = new rpc.Server(d.rpcUrl);
const vault = new Contract(d.contracts.vault);
const usdc = new Contract(d.contracts.usd);
const dir = new URL("./.stress/", import.meta.url);
const keysFile = new URL("keys.json", dir);
const logFile = new URL("log.jsonl", dir);
const reportFile = new URL("../deployments/stress-testnet.json", import.meta.url);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
const addr = (a) => nativeToScVal(Address.fromString(a), { type: "address" });
const i128 = (n) => nativeToScVal(BigInt(n), { type: "i128" });
const u32 = (n) => nativeToScVal(n, { type: "u32" });

// ---- bookkeeping ------------------------------------------------------------------------------

function readLog() {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}
let okCount = readLog().filter((r) => r.ok && r.kind !== "setup").length;
let sentCount = 0;
function record(r) {
  appendFileSync(logFile, JSON.stringify({ t: new Date().toISOString(), ...r }) + "\n");
  if (r.ok && r.kind !== "setup") okCount++;
}

// One shared token bucket keeps the whole run at RATE sends per second.
let nextSlot = Date.now();
async function slot() {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + 1000 / RATE;
  if (at > now) await sleep(at - now);
}

// ---- contract calls ---------------------------------------------------------------------------

const errCode = (s) => {
  const m = /Error\(Contract, #(\d+)\)/.exec(s ?? "");
  return m ? `contract#${m[1]}` : null;
};

async function read(op) {
  const src = new Account(Keypair.random().publicKey(), "0");
  const tx = new TransactionBuilder(src, { fee: "100", networkPassphrase: d.passphrase }).addOperation(op).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(errCode(sim.error) ?? sim.error);
  return scValToNative(sim.result.retval);
}

/** Simulate, sign, send and confirm one call from wallet `w`. Records the attempt either way. */
async function call(w, kind, op) {
  const t0 = Date.now();
  let hash = null;
  try {
    if (!w.account) w.account = await server.getAccount(w.pk);
    const tx = new TransactionBuilder(w.account, { fee: "10000", networkPassphrase: d.passphrase })
      .addOperation(op)
      .setTimeout(60)
      .build();
    // Take the send slot first, so the simulation is fresh when the transaction lands.
    await slot();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      w.account = null; // the sequence number was not used
      throw new Error(errCode(sim.error) ?? `simulate: ${sim.error.slice(0, 120)}`);
    }
    // Other wallets change the vault's queue and pool between simulation and inclusion: leave room.
    const data = sim.transactionData;
    const built = data.build();
    const res = built.resources;
    data.setResources(
      Math.ceil(Number(res.instructions) * 1.3),
      Math.ceil(Number(res.diskReadBytes) * 1.2) + 1000,
      Math.ceil(Number(res.writeBytes) * 1.2) + 1000,
    );
    data.setResourceFee(String((BigInt(built.resourceFee) * 3n) / 2n));
    const prepared = rpc.assembleTransaction(tx, sim).setSorobanData(data.build()).build();
    prepared.sign(w.kp);
    sentCount++;
    const tSend = Date.now();
    const sent = await server.sendTransaction(prepared);
    hash = sent.hash;
    if (sent.status !== "PENDING") {
      w.account = null;
      throw new Error(`send ${sent.status}${sent.errorResult ? " " + sent.errorResult.result().switch().name : ""}`);
    }
    for (let i = 0; i < 60; i++) {
      await sleep(1000);
      const r = await server.getTransaction(hash);
      if (r.status === "SUCCESS") {
        const ret = r.returnValue ? scValToNative(r.returnValue) : null;
        record({ w: w.i, kind, ok: true, hash, ms: Date.now() - tSend, total_ms: Date.now() - t0, ledger: r.ledger, ...(kind === "settle" ? { filled: ret } : {}) });
        return ret;
      }
      if (r.status === "FAILED") {
        w.account = null;
        throw new Error("failed on chain");
      }
    }
    w.account = null;
    throw new Error("not confirmed in 60 s");
  } catch (e) {
    const err = String(e?.message ?? e).slice(0, 160);
    record({ w: w.i, kind, ok: false, hash, ms: Date.now() - t0, err });
    return undefined;
  }
}

const balanceOf = (token, who) => read(token.call("balance", addr(who))).then(BigInt);

// ---- wallets ----------------------------------------------------------------------------------

function loadWallets() {
  mkdirSync(dir, { recursive: true });
  let keys = existsSync(keysFile) ? JSON.parse(readFileSync(keysFile, "utf8")) : [];
  while (keys.length < WALLETS) keys.push({ secret: Keypair.random().secret(), funded: false });
  writeFileSync(keysFile, JSON.stringify(keys, null, 1), { mode: 0o600 });
  return keys.slice(0, WALLETS).map((k, i) => {
    const kp = Keypair.fromSecret(k.secret);
    return { i, kp, pk: kp.publicKey(), key: k, account: null, orderAt: 0, hasOrder: false };
  });
}

async function fund(ws, keys) {
  const todo = ws.filter((w) => !w.key.funded);
  console.log(`funding ${todo.length} wallets`);
  let n = 0;
  const worker = async () => {
    while (todo.length) {
      const w = todo.shift();
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          await friendbot(w.pk);
          break;
        } catch (e) {
          if (/400/.test(String(e))) break; // already funded
          await sleep(3000 * (attempt + 1));
        }
      }
      try {
        const t0 = Date.now();
        const hash = await buyUsdc(d, w.kp, USDC_EACH, USDC_EACH * 2.5);
        record({ w: w.i, kind: "setup", ok: true, hash, ms: Date.now() - t0 });
        w.key.funded = true;
        writeFileSync(keysFile, JSON.stringify(keys, null, 1), { mode: 0o600 });
      } catch (e) {
        record({ w: w.i, kind: "setup", ok: false, err: String(e?.message ?? e).slice(0, 160) });
      }
      if (++n % 10 === 0) console.log(`  ${n} funded`);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
}

// ---- behaviour --------------------------------------------------------------------------------

let open = 0; // orders this run has open in the vault
let stop = false;

async function step(w, ws) {
  const now = Date.now();
  if (w.hasOrder) {
    if (now - w.orderAt < 25_000) return sleep(5000);
    const o = await read(vault.call("order", addr(w.pk))).catch(() => undefined);
    if (o === null) {
      w.hasOrder = false;
      open--;
      return;
    }
    if (now - w.orderAt > 90_000 && Math.random() < 0.3) {
      // May be refused with OrderReady once a live price arrived: that is the contract working.
      const r = await call(w, "cancel", vault.call("cancel", addr(w.pk)));
      if (r !== undefined) {
        w.hasOrder = false;
        open--;
      }
      return;
    }
    return side(w, ws);
  }
  const r = Math.random();
  if (r < 0.5 && open < OPEN_LIMIT) {
    const usd = await balanceOf(usdc, w.pk).catch(() => 0n);
    const shares = await balanceOf(vault, w.pk).catch(() => 0n);
    const buy = shares === 0n || (usd > 20n * USD && Math.random() < 0.55);
    let res;
    if (buy && usd > 10n * USD) {
      const amount = BigInt(Math.round(rand(10, 50))) * USD;
      open++;
      res = await call(w, "place_buy", vault.call("place_buy", addr(w.pk), i128(amount)));
    } else if (shares > 0n) {
      const part = (shares * BigInt(Math.round(rand(30, 100)))) / 100n;
      open++;
      res = await call(w, "place_sell", vault.call("place_sell", addr(w.pk), i128(part > 0n ? part : shares)));
    } else return side(w, ws);
    if (res === undefined) open--;
    else {
      w.hasOrder = true;
      w.orderAt = Date.now();
    }
    return;
  }
  return side(w, ws);
}

/** Something that does not take an order slot. */
async function side(w, ws) {
  const r = Math.random();
  const to = pick(ws.filter((x) => x !== w)).pk;
  if (r < 0.45) {
    const shares = await balanceOf(vault, w.pk).catch(() => 0n);
    if (shares > SHARE / 100n) {
      const amount = shares / BigInt(Math.round(rand(5, 20)));
      return call(w, "share_transfer", vault.call("transfer", addr(w.pk), addr(to), i128(amount)));
    }
  }
  if (r < 0.8) {
    const amount = BigInt(Math.round(rand(1, 5))) * USD;
    return call(w, "usdc_transfer", usdc.call("transfer", addr(w.pk), addr(to), i128(amount)));
  }
  const lp = await read(vault.call("lp_balance", addr(w.pk))).then(BigInt).catch(() => 0n);
  if (lp > 0n && Math.random() < 0.5) return call(w, "lp_withdraw", vault.call("lp_withdraw", addr(w.pk), i128(lp)));
  const amount = BigInt(Math.round(rand(5, 15))) * USD;
  return call(w, "lp_deposit", vault.call("lp_deposit", addr(w.pk), i128(amount)));
}

/** One wallet keeps the queue moving, as the relayer and the app do; it sends only when an order is ready. */
async function settler(w) {
  while (!stop) {
    const ready = await read(vault.call("settle", u32(10))).catch(() => 0);
    if (ready > 0) await call(w, "settle", vault.call("settle", u32(10)));
    else await sleep(4000);
  }
}

async function snapshot() {
  const [pool, nav, supply] = await Promise.all([
    read(vault.call("pool")),
    read(vault.call("nav_info")),
    read(vault.call("total_supply")),
  ]);
  const j = (x) => JSON.parse(JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  return { at: new Date().toISOString(), pool: j(pool), nav: j(nav), total_supply: String(supply) };
}

// ---- modes ------------------------------------------------------------------------------------

async function run() {
  const ws = loadWallets();
  const keys = JSON.parse(readFileSync(keysFile, "utf8"));
  ws.forEach((w, i) => (w.key = keys[i]));
  await fund(ws, keys);
  const live = ws.filter((w) => w.key.funded);
  const meta = new URL("meta.json", dir);
  const m = existsSync(meta) ? JSON.parse(readFileSync(meta, "utf8")) : { before: await snapshot() };
  writeFileSync(meta, JSON.stringify(m, null, 1));
  // Orders left open by an earlier, interrupted run.
  await Promise.all(
    live.map(async (w) => {
      const o = await read(vault.call("order", addr(w.pk))).catch(() => null);
      if (o) {
        w.hasOrder = true;
        w.orderAt = Date.now() - 30_000;
        open++;
      }
    }),
  );
  console.log(`${live.length} wallets trading; ${okCount}/${TARGET} confirmed so far; ${RATE} sends/s`);
  const t0 = Date.now();
  const ticker = setInterval(() => {
    const mins = (Date.now() - t0) / 60000;
    console.log(`${new Date().toISOString().slice(11, 19)}  confirmed ${okCount}/${TARGET}  sent ${sentCount}  open ${open}  ${(sentCount / mins / 60).toFixed(1)}/s`);
  }, 60_000);
  const settlers = live.slice(0, 1).map(settler);
  await Promise.all(
    live.slice(1).map(async (w) => {
      await sleep(Math.random() * 20_000);
      while (okCount < TARGET && !stop) {
        try {
          await step(w, live);
        } catch (e) {
          await sleep(3000);
        }
      }
    }),
  );
  stop = true;
  await Promise.all(settlers);
  clearInterval(ticker);
  console.log(`done: ${okCount} confirmed`);
}

async function unwind() {
  const ws = loadWallets().filter((w) => w.key.funded);
  let n = 0;
  const work = ws.slice();
  const worker = async () => {
    while (work.length) {
      const w = work.shift();
      const o = await read(vault.call("order", addr(w.pk))).catch(() => null);
      if (o) await call(w, "cancel", vault.call("cancel", addr(w.pk)));
      const lp = await read(vault.call("lp_balance", addr(w.pk))).then(BigInt).catch(() => 0n);
      if (lp > 0n) await call(w, "lp_withdraw", vault.call("lp_withdraw", addr(w.pk), i128(lp)));
      const shares = await balanceOf(vault, w.pk).catch(() => 0n);
      if (shares > 0n) await call(w, "place_sell", vault.call("place_sell", addr(w.pk), i128(shares)));
      n++;
    }
  };
  await Promise.all(Array.from({ length: 10 }, worker));
  console.log(`${n} wallets unwound; their sells fill on the next live prices (anyone can settle)`);
  const s = ws[0];
  for (let i = 0; i < 20; i++) {
    const q = await read(vault.call("queue")).catch(() => []);
    if (!q.length) break;
    await call(s, "settle", vault.call("settle", u32(10)));
    await sleep(15_000);
  }
  const meta = new URL("meta.json", dir);
  const m = JSON.parse(readFileSync(meta, "utf8"));
  m.after = await snapshot();
  writeFileSync(meta, JSON.stringify(m, null, 1));
}

function pct(xs, p) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

function report() {
  const log = readLog();
  const ws = loadWallets();
  const m = existsSync(new URL("meta.json", dir)) ? JSON.parse(readFileSync(new URL("meta.json", dir), "utf8")) : {};
  const calls = log.filter((r) => r.kind !== "setup");
  const kinds = {};
  for (const r of calls) {
    const k = (kinds[r.kind] ??= { attempts: 0, confirmed: 0, ms: [], refused: {} });
    k.attempts++;
    if (r.ok) {
      k.confirmed++;
      k.ms.push(r.ms);
    } else k.refused[r.err] = (k.refused[r.err] ?? 0) + 1;
  }
  const ok = calls.filter((r) => r.ok);
  const times = ok.map((r) => Date.parse(r.t));
  const spanS = times.length ? (Math.max(...times) - Math.min(...times)) / 1000 : 0;
  const ledgers = new Set(ok.map((r) => r.ledger));
  const out = {
    what: "Scripted stress test of the live testnet vault. These wallets are not users.",
    script: "tools/stress.mjs",
    from: times.length ? new Date(Math.min(...times)).toISOString() : null,
    to: times.length ? new Date(Math.max(...times)).toISOString() : null,
    wallets: ws.filter((w) => w.key.funded).map((w) => w.pk),
    setup: { usdc_purchases: log.filter((r) => r.kind === "setup" && r.ok).length },
    attempts: calls.length,
    confirmed: ok.length,
    ledgers: ledgers.size,
    per_second: spanS ? +(ok.length / spanS).toFixed(2) : null,
    latency_ms: { p50: pct(ok.map((r) => r.ms), 50), p95: pct(ok.map((r) => r.ms), 95) },
    by_kind: Object.fromEntries(
      Object.entries(kinds).map(([k, v]) => [
        k,
        { attempts: v.attempts, confirmed: v.confirmed, p50_ms: pct(v.ms, 50), p95_ms: pct(v.ms, 95), refused: v.refused },
      ]),
    ),
    samples: Object.fromEntries(Object.keys(kinds).map((k) => [k, ok.filter((r) => r.kind === k).slice(0, 3).map((r) => r.hash)])),
    vault_before: m.before ?? null,
    vault_after: m.after ?? null,
  };
  writeFileSync(reportFile, JSON.stringify(out, null, 1) + "\n");
  console.log(JSON.stringify({ ...out, wallets: out.wallets.length, samples: undefined, vault_before: undefined, vault_after: undefined }, null, 1));
}

process.on("SIGINT", () => {
  stop = true;
  console.log("stopping after the calls in flight");
});

if (argv.includes("--report")) report();
else if (argv.includes("--unwind")) await unwind();
else await run();
