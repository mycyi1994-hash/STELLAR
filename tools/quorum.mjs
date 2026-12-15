// Testnet only. Deploy a separate guard or run one independently operated worker.
// See docs/quorum.md. No operator holds any of the other two signing keys.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Keypair, Networks, StrKey, rpc } from "@stellar/stellar-sdk";
import { checkFeeds, clientFor, readLatest } from "./chainlink.mjs";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { client, pad } from "./stellar.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const wasmDir = "target/wasm32v1-none/release/";
const file = process.env.QUORUM_FILE || new URL("../deployments/quorum-testnet.json", import.meta.url);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const keys = ["index", "check"];

export function signersFrom(value) {
  const signers = (value ?? "").split(",").map((s) => s.trim());
  if (
    signers.length !== 3 ||
    new Set(signers).size !== 3 ||
    !signers.every((s) => StrKey.isValidEd25519PublicKey(s))
  ) {
    throw new Error("QUORUM_SIGNERS must contain three distinct comma-separated Stellar public keys");
  }
  return signers;
}

function deploy() {
  const signers = signersFrom(process.env.QUORUM_SIGNERS);
  const admin = process.env.QUORUM_DEPLOYER || "orbit7-admin";
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,62}$/.test(admin) || StrKey.isValidEd25519SecretSeed(admin)) {
    throw new Error("QUORUM_DEPLOYER must name a public CLI alias");
  }
  if (existsSync(file)) throw new Error("Deployment file exists. Select a new QUORUM_FILE.");
  const base = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"));
  const stellar = (args) =>
    execFileSync("stellar", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }).trim();
  stellar(["contract", "build"]);
  function create(name, cfg) {
    const id = stellar([
      "contract",
      "deploy",
      "--wasm",
      wasmDir + name + ".wasm",
      "--source",
      admin,
      "--network",
      "testnet",
      "--",
      "--cfg",
      JSON.stringify(cfg),
    ]);
    if (!StrKey.isValidContract(id)) throw new Error("Unexpected contract ID");
    console.log(name, id);
    return id;
  }
  const relay = (key) => create("orbit7_quorum", { signers, symbols: SYMBOLS, source: SOURCES[key].name });
  const indexRelay = relay("index");
  const checkRelay = relay("check");
  const guard = { ...base.guard, primary: indexRelay, check: checkRelay };
  const contracts = { clock: guard.clock, indexRelay, checkRelay, guard: create("orbit7_guard", guard) };
  const d = {
    network: "testnet",
    passphrase: Networks.TESTNET,
    rpcUrl: base.rpcUrl,
    deployedAt: new Date().toISOString(),
    signers,
    contracts,
    guard,
    quorumSha256: sha(readFileSync(root + wasmDir + "orbit7_quorum.wasm")),
    guardSha256: sha(readFileSync(root + wasmDir + "orbit7_guard.wasm")),
  };
  writeFileSync(file, JSON.stringify(d, null, 2) + "\n", { flag: "wx" });
  console.log("New guard for explicit opt-in:", contracts.guard);
}

export function validateDeployment(d) {
  if (d.network !== "testnet" || d.passphrase !== Networks.TESTNET) throw new Error("Testnet only");
  signersFrom(d.signers.join(","));
  const ids = ["indexRelay", "checkRelay", "guard", "clock"].map((name) => d.contracts[name]);
  if (
    !ids.every((id) => StrKey.isValidContract(id)) ||
    new Set(ids).size !== ids.length ||
    d.guard.primary !== ids[0] ||
    d.guard.check !== ids[1] ||
    d.guard.clock !== ids[3] ||
    !/^[a-f0-9]{64}$/.test(d.quorumSha256) ||
    (d.guardSha256 != null && !/^[a-f0-9]{64}$/.test(d.guardSha256)) ||
    !["max_gap_bps", "max_age", "check_max_age"].every((k) => Number.isSafeInteger(d.guard[k]) && d.guard[k] > 0)
  ) {
    throw new Error("Invalid deployment manifest");
  }
}

export function summarize(h, signers, maxAge) {
  const minute = (t) => Math.floor(Number(t) / 60);
  const total = minute(h.as_of) - minute(h.since) + 1;
  const age = (t) => (Number(t) ? Number(h.as_of) - Number(t) : null);
  const confirmedAge = age(h.confirmed_at);
  const percent = (count) => Number(((Number(count) / total) * 100).toFixed(2));
  return {
    ledgerTimestamp: Number(h.as_of),
    observedMinutes: total,
    confirmedMinutes: Number(h.confirmed_minutes),
    confirmationPct: percent(h.confirmed_minutes),
    confirmationAgeSeconds: confirmedAge,
    confirmation: confirmedAge === null ? "waiting" : confirmedAge > maxAge ? "stale" : "fresh",
    operators: signers.map((key, i) => ({
      key,
      lastSeenSecondsAgo: age(h.last_seen[i]),
      participationPct: percent(h.active_minutes[i]),
      signedLatest: Boolean(h.participants & (1 << i)),
    })),
  };
}

export async function openRelays(d, secret) {
  const server = new rpc.Server(d.rpcUrl);
  // Compare the manifest with on-chain code and configuration before signing anything.
  return Promise.all(
    keys.map(async (key) => {
      const id = d.contracts[key + "Relay"];
      if (sha(await server.getContractWasmByContractId(id)) !== d.quorumSha256) {
        throw new Error("Quorum bytecode mismatch: " + key);
      }
      const relay = await client(d, id, secret);
      const cfg = (await relay.config()).result;
      if (
        cfg.signers.join() !== d.signers.join() ||
        cfg.symbols.join() !== SYMBOLS.join() ||
        cfg.source !== SOURCES[key].name
      )
        throw new Error("Quorum configuration mismatch: " + key);
      return { key, relay };
    }),
  );
}

export async function verifyGuard(d) {
  const guard = await client(d, d.contracts.guard);
  const cfg = (await guard.config()).result;
  for (const k of ["primary", "check", "clock", "max_age", "max_gap_bps", "check_max_age"]) {
    if (String(cfg[k]) !== String(d.guard[k])) throw new Error("Guard configuration mismatch: " + k);
  }
  const digest = d.guardSha256 ?? d.wasm?.guard;
  if (digest && sha(await new rpc.Server(d.rpcUrl).getContractWasmByContractId(d.contracts.guard)) !== digest) {
    throw new Error("Guard bytecode mismatch");
  }
  return guard;
}

export function operatorHealth(report, key) {
  const feeds = keys.map((k) => report[k]);
  const problems = [];
  for (const [i, f] of feeds.entries()) {
    if (f.confirmation !== "fresh") problems.push(keys[i] + ": " + f.confirmation);
    const signer = f.operators.find((x) => x.key === key);
    if (!signer) throw new Error("QUORUM_OPERATOR_PUBLIC is missing or not a member");
    if (signer.lastSeenSecondsAgo === null || signer.lastSeenSecondsAgo > 120)
      problems.push(keys[i] + ": signer silent");
  }
  return { healthy: problems.length === 0, problems };
}

async function status(d, relays, checkOperator) {
  const [guard, results] = await Promise.all([
    verifyGuard(d),
    Promise.all(
      relays.map(async ({ key, relay }) => [
        key,
        summarize((await relay.health()).result, d.signers, d.guard.max_age),
      ]),
    ),
  ]);
  const report = Object.fromEntries(results);
  if (results.every(([, h]) => h.confirmation !== "waiting")) {
    const v = (await guard.verdict({ assets: SYMBOLS })).result;
    report.guard = { reason: v.reason, maxGapBps: v.max_gap_bps };
  }
  if (checkOperator) report.service = operatorHealth(report, process.env.QUORUM_OPERATOR_PUBLIC);
  console.log(JSON.stringify(report, null, 2));
  if (results.some(([, h]) => h.confirmation !== "fresh") || report.service?.healthy === false)
    process.exitCode = 2;
}

// Supports systemd LoadCredential, a read-only file mount, or the previous
// environment variable. Never choose an identity silently when both are set.
export function signingSecret(env) {
  if (env.QUORUM_SECRET && env.QUORUM_SECRET_FILE) throw new Error("Specify a single key source");
  const value = env.QUORUM_SECRET_FILE ? readFileSync(env.QUORUM_SECRET_FILE, "utf8").trim() : env.QUORUM_SECRET;
  if (!value || !StrKey.isValidEd25519SecretSeed(value)) throw new Error("Missing or invalid signer key");
  if (env.QUORUM_OPERATOR_PUBLIC && env.QUORUM_OPERATOR_PUBLIC !== Keypair.fromSecret(value).publicKey())
    throw new Error("Signer does not match QUORUM_OPERATOR_PUBLIC");
  return value;
}

export async function observe(relay, read) {
  // An upper bound of "now" from the most recent closed ledger avoids both local
  // clock skew and attributing a later send time to the read.
  const observed_at = (await relay.health()).result.as_of;
  const rows = await read();
  const posts = rows.map((r) => ({ asset: r.symbol, price: r.price, source_time: r.sourceTime, round: r.round }));
  return { observed_at, posts };
}

export async function submitObservation({ key, relay, evm }, signer) {
  const snap = await observe(relay, () => readLatest(evm, SOURCES[key].feeds));
  const tx = await relay.post({ signer, ...snap });
  const sent = await pad(tx).signAndSend();
  if (sent.getTransactionResponse?.status !== "SUCCESS") throw new Error("Post did not finalize");
  return {
    source: key,
    tx: sent.sendTransactionResponse.hash,
    confirmed: sent.result,
    observedAt: Number(snap.observed_at),
    ledger: sent.getTransactionResponse.ledger,
  };
}

export async function prepareOperator(d, secret) {
  validateDeployment(d);
  if (!secret || !StrKey.isValidEd25519SecretSeed(secret)) throw new Error("Missing or invalid signer key");
  const signer = Keypair.fromSecret(secret).publicKey();
  const index = d.signers.indexOf(signer);
  if (index < 0) throw new Error("This account is not a quorum member");
  const [relays] = await Promise.all([openRelays(d, secret), verifyGuard(d)]);
  await Promise.all(
    relays.map(async (s) => {
      const source = SOURCES[s.key];
      s.evm = clientFor(source);
      const [chainId] = await Promise.all([s.evm.getChainId(), checkFeeds(s.evm, source.feeds)]);
      if (chainId !== source.chain.id) throw new Error("Wrong chain for " + s.key);
    }),
  );
  return { index, signer, relays };
}

async function main(command) {
  if (!command || command === "--help") {
    console.log("node tools/quorum.mjs deploy|status|health|once|run   # see docs/quorum.md");
    return;
  }
  if (command === "deploy") return deploy();
  if (!["status", "health", "once", "run"].includes(command)) {
    throw new Error("Usage: node tools/quorum.mjs deploy|status|health|once|run");
  }
  const d = JSON.parse(readFileSync(file, "utf8"));
  validateDeployment(d);
  if (process.env.STELLAR_RPC_URL) d.rpcUrl = process.env.STELLAR_RPC_URL;
  if (command === "status" || command === "health") return status(d, await openRelays(d), command === "health");
  const secret = signingSecret(process.env);
  const { index, signer, relays } = await prepareOperator(d, secret);
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const wait = (ms) =>
    sleep(ms, undefined, { signal: shutdown.signal }).catch((e) => {
      if (e.name !== "AbortError") throw e;
    });
  let failures = 0;
  // Stagger operators and serialize an operator's two sends (one sequence number
  // stream). Re-read every cycle, never re-sign an old snapshot with a new time.
  if (command === "run") await wait((index * 10000 - (Date.now() % 30000) + 30000) % 30000);
  do {
    const start = Date.now();
    let sent = 0;
    for (const s of relays) {
      if (shutdown.signal.aborted) return;
      try {
        const vote = await submitObservation(s, signer);
        sent++;
        console.log(new Date().toISOString(), s.key, vote.confirmed ? "confirmed" : "vote", vote.tx);
      } catch {
        // RPC errors can contain private URLs. Keep process logs to the feed name.
        console.error(new Date().toISOString(), s.key, "read or post failed");
        if (command === "once") process.exitCode = 1;
      }
    }
    if (command === "once") return;
    failures = sent === relays.length ? 0 : failures + 1;
    if (failures >= 4) throw new Error("Four incomplete worker cycles. Restart to refresh client state.");
    await wait(Math.max(1000, 30000 - (Date.now() - start)));
  } while (true);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2]).catch((err) => {
    const message = String(err.message)
      .split("\n")[0]
      .replace(/https?:\/\/\S+/g, "[RPC]");
    console.error(message.replace(/S[A-Z2-7]{55}/g, "[redacted]"));
    process.exitCode = 1;
  });
}
