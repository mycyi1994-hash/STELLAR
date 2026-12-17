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
//   node stress.mjs --cancel                               cancel every waiting stress order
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
import { buyUsdc, deployment, friendbot, xdrResultName } from "./stellar.mjs";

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

// The rejection code of a send (e.g. txBadSeq). SDK 17 decodes XDR results to plain fields
// ({ result: { tx_bad_seq: ... } }); older ones had accessor methods.
function resultName(sent) {
  return xdrResultName(sent.errorResult);
}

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
      throw new Error(`send ${sent.status} ${resultName(sent)}`.trim());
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

// Cancel every stress order still waiting, e.g. while the two price sources disagree and nothing
// fills, so the queue is free for real users until a full --unwind can sell.
async function cancelAll() {
  let n = 0;
  for (const w of loadWallets().filter((x) => x.key.funded)) {
    if (!(await read(vault.call("order", addr(w.pk))).catch(() => null))) continue;
    await call(w, "unwind_cancel", vault.call("cancel", addr(w.pk))).catch(() => {});
    n++;
  }
  console.log(`cancelled ${n} open orders`);
}

async function unwind() {
  // Give the vault back: cancel or settle every open order, sell every share in waves that leave
  // room in the 50-order queue for real users, then take the LP money out.
  const ws = loadWallets().filter((w) => w.key.funded);
  const s = ws[0];
  const settleAll = async () => {
    for (let i = 0; i < 40; i++) {
      const q = await read(vault.call("queue")).catch(() => []);
      if (!q.length) return;
      await call(s, "unwind_settle", vault.call("settle", u32(10))).catch(() => {});
      await sleep(8_000);
    }
  };
  await sleep(25_000);
  await settleAll();
  for (const w of ws) {
    if (await read(vault.call("order", addr(w.pk))).catch(() => null))
      await call(w, "unwind_cancel", vault.call("cancel", addr(w.pk))).catch(() => {});
  }
  for (let pass = 0; pass < 12; pass++) {
    const todo = [];
    for (const w of ws) {
      const shares = await balanceOf(vault, w.pk).catch(() => 0n);
      if (shares > 0n) todo.push([w, shares]);
    }
    console.log(`pass ${pass}: ${todo.length} wallets still hold sMAG7`);
    if (!todo.length) break;
    await Promise.all(
      todo.slice(0, 30).map(([w, sh]) => call(w, "unwind_sell", vault.call("place_sell", addr(w.pk), i128(sh))).catch(() => {})),
    );
    await sleep(25_000);
    await settleAll();
  }
  for (const w of ws) {
    const lp = await read(vault.call("lp_balance", addr(w.pk))).then(BigInt).catch(() => 0n);
    if (lp > 0n) await call(w, "unwind_lp_withdraw", vault.call("lp_withdraw", addr(w.pk), i128(lp))).catch(() => {});
  }
  const meta = new URL("meta.json", dir);
  const m = JSON.parse(readFileSync(meta, "utf8"));
  m.after = await snapshot();
  writeFileSync(meta, JSON.stringify(m, null, 1));
  console.log("unwound", JSON.stringify(m.after));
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
  const span = (rs) => {
    const ts = rs.map((r) => Date.parse(r.t));
    return ts.length ? { from: new Date(Math.min(...ts)).toISOString(), to: new Date(Math.max(...ts)).toISOString(), s: (Math.max(...ts) - Math.min(...ts)) / 1000 } : {};
  };
  const scriptError = (r) => !r.ok && /is not a function/.test(r.err ?? "");
  // Run 1 sized each transaction exactly to its simulation; run 2 (from its first record with total_ms) adds a margin.
  const summarize = (rs, note) => {
    const ok = rs.filter((r) => r.ok);
    const { from, to, s } = span(rs);
    const perLedger = {};
    for (const r of ok) if (r.ledger) perLedger[r.ledger] = (perLedger[r.ledger] ?? 0) + 1;
    const kinds = {};
    for (const r of rs) {
      const k = (kinds[r.kind] ??= { attempts: 0, confirmed: 0, ms: [], failed: {} });
      k.attempts++;
      if (r.ok) {
        k.confirmed++;
        k.ms.push(r.ms);
      } else k.failed[r.err] = (k.failed[r.err] ?? 0) + 1;
    }
    return {
      note,
      from,
      to,
      attempts: rs.length,
      not_sent_script_error: rs.filter(scriptError).length,
      confirmed: ok.length,
      failed_on_chain: rs.filter((r) => !r.ok && r.err === "failed on chain").length,
      refused_by_contract: rs.filter((r) => !r.ok && /^contract#/.test(r.err ?? "")).length,
      per_second: s ? +(ok.length / s).toFixed(2) : null,
      ledgers: Object.keys(perLedger).length,
      max_per_ledger: Math.max(0, ...Object.values(perLedger)),
      send_to_confirm_ms: { p50: pct(ok.map((r) => r.ms), 50), p95: pct(ok.map((r) => r.ms), 95) },
      by_kind: Object.fromEntries(
        Object.entries(kinds).map(([k, v]) => [k, { attempts: v.attempts, confirmed: v.confirmed, p50_ms: pct(v.ms, 50), failed: v.failed }]),
      ),
      samples: Object.fromEntries(Object.keys(kinds).map((k) => [k, ok.filter((r) => r.kind === k).slice(0, 2).map((r) => r.hash)])),
    };
  };
  const setup = log.filter((r) => r.kind === "setup");
  const calls = log.filter((r) => r.kind !== "setup" && !r.kind.startsWith("unwind_"));
  const unwound = log.filter((r) => r.kind.startsWith("unwind_"));
  const cut = log.find((r) => r.total_ms !== undefined)?.t ?? "9999";
  const run1 = calls.filter((r) => r.t < cut);
  const run2 = calls.filter((r) => r.t >= cut);
  const padded = "simulated resources padded (instructions x1.3, reads and writes x1.2 + 1000 bytes, fee x1.5); the app and relayer pad instructions x1.25.";
  // A report for an earlier vault is kept as a one-line summary when the test is run again on a new one.
  const old = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, "utf8")) : null;
  const previous = old && (old.vault ?? null) !== d.contracts.vault
    ? [
        ...(old.previous ?? []),
        {
          vault: old.vault ?? "CBM2AETWALFGHGAH6PUICDVCCCO2CSZF3ILBKDPGHOMC725LISKWT5EP",
          from: old.runs[0]?.from,
          to: old.runs.at(-1)?.to,
          wallets: old.wallets.length,
          confirmed_total: old.confirmed_total,
          confirmed_calls: old.runs.reduce((n, r) => n + r.confirmed, 0),
        },
      ]
    : (old?.previous ?? []);
  const out = {
    what: "Scripted stress test of the live testnet vault. These wallets are not users.",
    script: "tools/stress.mjs",
    vault: d.contracts.vault,
    wallets: ws.filter((w) => w.key.funded).map((w) => w.pk),
    setup: { usdc_purchases: setup.filter((r) => r.ok).length },
    confirmed_total: log.filter((r) => r.ok).length,
    runs: run1.length
      ? [
          summarize(run1, "Run 1: each transaction sized exactly to its simulation. Under load the order queue changed between simulation and inclusion and transactions ran out of their resource budget on chain (INVOKE_HOST_FUNCTION_RESOURCE_LIMIT_EXCEEDED); a script bug also stopped some before sending. Stopped and fixed."),
          summarize(run2, "Run 2: " + padded),
        ]
      : [summarize(run2, "One run, " + padded)],
    unwind: { confirmed: unwound.filter((r) => r.ok).length, failed: unwound.filter((r) => !r.ok).length },
    vault_before: m.before ?? null,
    vault_after: m.after ?? null,
    previous,
  };
  writeFileSync(reportFile, JSON.stringify(out, null, 1) + "\n");
  const brief = (r) => ({ ...r, by_kind: undefined, samples: undefined, note: undefined });
  console.log(JSON.stringify({ wallets: out.wallets.length, confirmed_total: out.confirmed_total, runs: out.runs.map(brief) }, null, 1));
}

process.on("SIGINT", () => {
  stop = true;
  console.log("stopping after the calls in flight");
});

if (argv.includes("--report")) report();
else if (argv.includes("--unwind")) await unwind();
else if (argv.includes("--cancel")) await cancelAll();
else await run();
