// Testnet service for permissionless settlement and scheduled rebalancing.
// Clients below are read-only. The only signed instructions are constructed locally in prepare().
import {
  Contract,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  contract,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  openSync,
  closeSync,
  fsyncSync,
  mkdirSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import factory from "../deployments/factory-testnet.json" with { type: "json" };
import market from "../deployments/testnet.json" with { type: "json" };

const batch = 5,
  perTick = 4,
  page = 200,
  dailyMax = 100_000_000,
  perTxMax = 2_000_000;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const tag = nativeToScVal("created", { type: "symbol" }).toXDR("base64");
const address = (s) => StrKey.isValidEd25519PublicKey(s) || StrKey.isValidContract(s);
const json = (obj) => JSON.stringify(obj, (_, v) => (typeof v === "bigint" ? String(v) : v));
const safe = (error) =>
  String(error?.message || "RPC error")
    .split("\n")[0]
    .replace(/S[A-Z2-7]{55}/g, "[redacted]")
    .slice(0, 150);
function ensure(ok, msg) {
  if (!ok) throw Error(msg);
}
function time(health) {
  const seconds = Number(health.latestLedgerCloseTime);
  ensure(
    health.status === "healthy" && Number.isSafeInteger(seconds) && Math.abs(seconds - Date.now() / 1000) < 90,
    "Unhealthy or stale RPC clock",
  );
  return seconds;
}
export function allowlist(value = "") {
  if (value === "registered") return null;
  if (!value.trim()) return [];
  const ids = [...new Set(value.split(",").map((s) => s.trim()))];
  ensure(ids.length <= 100 && ids.every((id) => StrKey.isValidContract(id)), "Invalid KEEPER_VAULTS");
  return ids;
}
export function blank() {
  return {
    version: 1,
    factory: factory.factory,
    from: market.eventsFrom,
    registry: [],
    rotation: 0,
    history: [],
    pending: null,
    day: 0,
    spent: 0,
  };
}
export function readState(file) {
  if (!existsSync(file)) return blank();
  const s = JSON.parse(readFileSync(file, "utf8"));
  ensure(
    s.version === 1 &&
      s.factory === factory.factory &&
      Array.isArray(s.registry) &&
      s.registry.every((id) => StrKey.isValidContract(id)) &&
      Array.isArray(s.history) &&
      [s.rotation, s.from, s.day, s.spent].every((n) => Number.isSafeInteger(n) && n >= 0) &&
      (s.pending === null ||
        (/^[0-9a-f]{64}$/.test(s.pending.hash) && Number.isSafeInteger(s.pending.expires))),
    "Invalid checkpoint. Refusing to sign.",
  );
  return s;
}
export function checkpoint(file, s) {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = file + "." + randomUUID();
  writeFileSync(temp, json(s) + "\n", { mode: 0o600, flag: "wx", flush: true });
  renameSync(temp, file);
  const fd = openSync(dir, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function parseEvent(e) {
  const contractId = e.contractId?.contractId?.() ?? e.contractId;
  if (contractId !== factory.factory || e.inSuccessfulContractCall === false) return null;
  const [name, creator, id] = e.topic.map((t) => scValToNative(t));
  if (name !== "created" || !address(creator) || !StrKey.isValidContract(id)) return null;
  return id;
}
// Keep a complete ledger checkpoint. If a full page cuts a ledger, re-read that ledger.
// A ledger with >= page entries is paged by cursor before advancing.
export async function discover(server, s, h) {
  ensure(h.latestLedger >= s.from - 1, "Testnet ledger regressed. Check the deployment before restarting.");
  let from = Math.max(s.from, h.oldestLedger + 1);
  if (from > s.from) s.gapBefore = from;
  const seen = new Set(s.registry);
  const filters = [{ type: "contract", contractIds: [factory.factory], topics: [[tag, "*", "*"]] }];
  for (let i = 0; i < 4 && from <= h.latestLedger; i++) {
    const endLedger = Math.min(from + 10_000, h.latestLedger + 1);
    let response = await server.getEvents({ startLedger: from, endLedger, filters, limit: page });
    for (let n = 0; ; n++) {
      for (const event of response.events) {
        if (event.ledger < from || event.ledger >= endLedger) continue;
        const id = parseEvent(event);
        if (id) seen.add(id);
      }
      if (response.events.length < page || response.events.at(-1).ledger >= endLedger) break;
      ensure(n < 25 && response.cursor, "Too many events in one range. Check RPC continuity.");
      response = await server.getEvents({ cursor: response.cursor, filters, limit: page });
    }
    from = endLedger;
  }
  s.registry = [...seen];
  s.from = from;
}
export function targets(s, allowed) {
  // Explicit addresses can be recovered even after RPC event expiry. The on-chain lookup
  // and WASM hash checks are mandatory for either selection mode.
  const candidates = allowed?.length ? allowed : s.registry;
  if (!candidates.length) return [];
  const n = Math.min(candidates.length, perTick),
    offset = s.rotation % candidates.length;
  return Array.from({ length: n }, (_, i) => candidates[(offset + i) % candidates.length]);
}
export function decide(nav, pool, interval, now) {
  const next = Number(pool.last_rebalance) + Number(interval);
  if (
    nav.live !== true ||
    nav.blocked_by !== 0 ||
    nav.state !== 0 ||
    typeof nav.nav !== "bigint" ||
    nav.nav <= 0n ||
    typeof nav.oldest_check !== "bigint" ||
    typeof nav.closes_at !== "bigint" ||
    !Number.isSafeInteger(nav.max_gap_bps) ||
    nav.max_gap_bps < 0 ||
    !Number.isSafeInteger(next) ||
    next < 1 ||
    typeof pool.paused !== "boolean" ||
    !Number.isSafeInteger(pool.open_orders) ||
    pool.open_orders < 0 ||
    Number(nav.oldest_check) > now + 10 ||
    now - Number(nav.oldest_check) > market.guard.max_age ||
    nav.max_gap_bps > market.guard.max_gap_bps ||
    now >= Number(nav.closes_at)
  )
    return { next, action: "guard-held" };
  // A vault pause stops entries and rebalances. The contract still refunds pending
  // purchases and pays for exits. The global keeper STOP file halts all submissions.
  if (pool.open_orders > 0) return { next, action: "settle" };
  if (pool.paused) return { next, action: "paused" };
  if (now >= next) return { next, action: "rebalance" };
  return { next, action: "idle" };
}
export function reserve(s, fee, now) {
  ensure(Number.isSafeInteger(fee) && fee > 0 && fee <= perTxMax, "Keeper transaction fee limit reached");
  const day = Math.floor(now / 86400);
  ensure(day >= s.day, "Unexpected ledger day");
  if (day > s.day) {
    s.day = day;
    s.spent = 0;
  }
  ensure(s.spent + fee <= dailyMax, "Keeper daily budget exhausted");
  s.spent += fee;
}
export function dependencies() {
  ensure(
    market.network === "testnet" &&
      market.passphrase === Networks.TESTNET &&
      factory.network === "testnet" &&
      factory.usd === market.contracts.usd &&
      factory.guard === market.contracts.guard,
    "Keeper deployment mismatch",
  );
  const server = new rpc.Server(market.rpcUrl, { timeout: 20000 });
  const clients = new Map();
  const get = async (id) => {
    if (!clients.has(id)) {
      if (clients.size > 100) clients.delete(clients.keys().next().value);
      clients.set(
        id,
        await contract.Client.from({
          contractId: id,
          server,
          rpcUrl: market.rpcUrl,
          networkPassphrase: Networks.TESTNET,
        }),
      );
    }
    return clients.get(id);
  };
  return { server, get };
}
export async function checkFactory({ server, get }) {
  const [wasm, f] = await Promise.all([
    server.getContractWasmByContractId(factory.factory),
    get(factory.factory),
  ]);
  ensure(digest(wasm) === factory.factoryHash, "Unrecognized factory code");
  const c = (await f.config()).result;
  ensure(
    c.guard === factory.guard &&
      c.usd === factory.usd &&
      Buffer.from(c.vault_hash).toString("hex") === factory.vaultHash,
    "Unexpected factory template",
  );
  return f;
}
export async function inspect({ server, get }, f, id) {
  ensure(StrKey.isValidContract(id), "Invalid vault");
  const [wasm, v] = await Promise.all([server.getContractWasmByContractId(id), get(id)]);
  ensure(digest(wasm) === factory.vaultHash, "Unrecognized weighted vault code");
  const [config, name] = await Promise.all([v.config(), v.symbol()]);
  const cfg = config.result;
  ensure(
    cfg.usd === factory.usd &&
      cfg.guard === factory.guard &&
      cfg.cap_bps === 8000 &&
      cfg.fill_delay === 20n &&
      cfg.rebalance_interval >= 86400n &&
      cfg.rebalance_interval <= 31536000n,
    "Unexpected vault configuration",
  );
  ensure(
    (await f.lookup({ creator: cfg.admin, symbol: name.result })).result === id,
    "Not registered by the factory",
  );
  const [nav, pool, health] = await Promise.all([v.nav_info(), v.pool(), server.getHealth()]);
  const now = time(health);
  const decision = decide(nav.result, pool.result, cfg.rebalance_interval, now);
  return {
    id,
    symbol: name.result,
    ...decision,
    orders: pool.result.open_orders,
    paused: pool.result.paused,
    blockedBy: nav.result.blocked_by,
  };
}
export async function prepare(server, payer, id, action) {
  ensure(action === "settle" || action === "rebalance", "Only settlement and rebalance are allowed");
  const [account, health] = await Promise.all([server.getAccount(payer), server.getHealth()]);
  const now = time(health),
    expires = now + 60;
  const args = action === "settle" ? [nativeToScVal(batch, { type: "u32" })] : [];
  const raw = new TransactionBuilder(account, { fee: "1000", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(id).call(action, ...args))
    .setTimebounds(0, expires)
    .build();
  const sim = await server.simulateTransaction(raw);
  ensure(
    rpc.Api.isSimulationSuccess(sim) && !sim.restorePreamble && sim.result?.auth?.length === 0,
    "Simulation failed, requires restoration or requested authorization",
  );
  const result = scValToNative(sim.result.retval);
  if (action === "settle" && result === 0) return null;
  ensure(
    action === "settle"
      ? Number.isInteger(result) && result > 0 && result <= batch
      : typeof result === "bigint" && result > 0n,
    "Unexpected simulation result",
  );
  const tx = rpc.assembleTransaction(raw, sim).build();
  ensure(
    tx.source === payer &&
      tx.operations.length === 1 &&
      tx.operations[0].type === "invokeHostFunction" &&
      !tx.operations[0].auth?.length,
    "Unexpected transaction envelope",
  );
  return { tx, expires, now };
}
export function signIntent(tx, signer) {
  tx.sign(signer);
  return Buffer.from(tx.hash()).toString("hex");
}
export async function reconcile(server, s, save) {
  const p = s.pending;
  if (!p) return null;
  const r = await server.getTransaction(p.hash);
  let outcome = r.status;
  if (r.status === "NOT_FOUND") {
    if (time(await server.getHealth()) <= p.expires + 10) return { status: "waiting", hash: p.hash };
    outcome = "expired-unconfirmed";
  }
  ensure(["SUCCESS", "FAILED", "expired-unconfirmed"].includes(outcome), "Unexpected receipt status");
  const record = {
    ...p,
    status: outcome,
    ledger: r.ledger,
    result: r.returnValue ? String(scValToNative(r.returnValue)) : null,
  };
  s.history = [...s.history, record].slice(-100);
  s.pending = null;
  save(s);
  return record;
}
export async function tick(deps, { state: s, allowed, signer = null, save = () => {}, halt = () => false }) {
  const { server } = deps;
  ensure(
    !signer || allowed === null || allowed?.length,
    "Signing requires an explicit vault allowlist or registered mode",
  );
  if (signer) {
    ensure(!s.signer || s.signer === signer.publicKey(), "Checkpoint belongs to another keeper");
    s.signer = signer.publicKey();
  }
  const report = { network: "testnet", dryRun: !signer, results: [] };
  if (halt()) return { ...report, halted: true };
  if (s.pending) {
    report.reconciled = await reconcile(server, s, save);
    if (s.pending) return report;
  }
  const [f, health] = await Promise.all([checkFactory(deps), server.getHealth()]);
  time(health);
  await discover(server, s, health);
  save(s);
  report.nextLedger = s.from;
  report.registered = s.registry.length;
  report.gapBefore = s.gapBefore;
  for (const id of targets(s, allowed)) {
    if (halt()) {
      report.halted = true;
      break;
    }
    let row = { id };
    try {
      row = await inspect(deps, f, id);
      if (row.action === "settle" || row.action === "rebalance") {
        if (signer) {
          const prep = await prepare(server, signer.publicKey(), id, row.action);
          if (!prep) row.action = "waiting-price";
          else if (halt()) {
            report.halted = true;
            break;
          } else {
            const { tx, expires, now } = prep;
            reserve(s, Number(tx.fee), now);
            const hash = signIntent(tx, signer);
            s.pending = { id, action: row.action, hash, expires, fee: Number(tx.fee) };
            save(s); // write ahead of broadcast. Uncertain outcomes block further signing.
            const sent = await server.sendTransaction(tx);
            ensure(
              sent.hash === hash && ["PENDING", "DUPLICATE"].includes(sent.status),
              "Submission not acknowledged",
            );
            row.receipt = await reconcile(server, s, save);
          }
        } else if (row.action === "settle") {
          const v = await deps.get(id);
          row.simulated = (await v.settle({ max: batch })).result;
          if (!row.simulated) row.action = "waiting-price";
        }
      }
    } catch (err) {
      row.error = safe(err);
    }
    report.results.push(row);
    s.rotation++;
    save(s);
    if (s.pending) break;
  }
  return report;
}

async function main() {
  const { values } = parseArgs({
    options: {
      send: { type: "boolean" },
      loop: { type: "boolean" },
      state: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log("node tools/keeper.mjs [--loop] [--send] [--state FILE]   See docs/keeper.md");
    return;
  }
  const file = resolve(
    values.state || process.env.KEEPER_STATE || resolve(homedir(), ".local/state/orbit7/keeper.json"),
  );
  const allowed = allowlist(process.env.KEEPER_VAULTS);
  if (values.send)
    ensure(
      process.env.KEEPER_SECRET_FILE,
      "Set KEEPER_SECRET_FILE to a testnet-only key file before enabling writes",
    );
  const signer = values.send
    ? Keypair.fromSecret(readFileSync(process.env.KEEPER_SECRET_FILE, "utf8").trim())
    : null;
  ensure(!signer || allowed === null || allowed.length, "Set KEEPER_VAULTS before enabling writes");
  const s = readState(file);
  const deps = dependencies();
  const stopped = () => existsSync(file + ".stop");
  let failures = 0;
  do {
    try {
      const result = await tick(deps, {
        state: s,
        allowed,
        signer,
        halt: stopped,
        save: signer ? (state) => checkpoint(file, state) : undefined,
      });
      console.log(json({ at: new Date().toISOString(), ...result }));
      if (
        result.results.some((r) => r.error || r.receipt?.status === "FAILED") ||
        result.reconciled?.status === "FAILED"
      )
        throw Error("Keeper action failed. Review the report.");
      failures = 0;
    } catch (err) {
      failures++;
      console.error(safe(err));
      if (!values.loop) process.exitCode = 1;
    }
    if (values.loop) await sleep(Math.min(120000, 15000 * 2 ** Math.min(3, failures)));
  } while (values.loop);
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => {
    console.error(safe(e));
    process.exitCode = 1;
  });
}
