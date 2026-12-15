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
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const keys = ["index", "check"];

export function signersFrom(value) {
  const signers = (value ?? "").split(",").map(s => s.trim());
  if (signers.length !== 3 || new Set(signers).size !== 3 ||
      !signers.every(s => StrKey.isValidEd25519PublicKey(s))) {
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
  const stellar = args => execFileSync("stellar", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
  }).trim();
  stellar(["contract", "build"]);
  function create(name, cfg) {
    const id = stellar(["contract", "deploy", "--wasm", wasmDir + name + ".wasm",
      "--source", admin, "--network", "testnet", "--", "--cfg", JSON.stringify(cfg)]);
    if (!StrKey.isValidContract(id)) throw new Error("Unexpected contract ID");
    console.log(name, id);
    return id;
  }
  const relay = key => create("orbit7_quorum", { signers, symbols: SYMBOLS, source: SOURCES[key].name });
  const indexRelay = relay("index");
  const checkRelay = relay("check");
  const guard = { ...base.guard, primary: indexRelay, check: checkRelay };
  const contracts = { clock: guard.clock, indexRelay, checkRelay, guard: create("orbit7_guard", guard) };
  const d = {
    network: "testnet", passphrase: Networks.TESTNET, rpcUrl: base.rpcUrl,
    deployedAt: new Date().toISOString(), signers, contracts, guard,
    quorumSha256: sha(readFileSync(root + wasmDir + "orbit7_quorum.wasm")),
  };
  writeFileSync(file, JSON.stringify(d, null, 2) + "\n", { flag: "wx" });
  console.log("New guard for explicit opt-in:", contracts.guard);
}

export function validateDeployment(d) {
  if (d.network !== "testnet" || d.passphrase !== Networks.TESTNET) throw new Error("Testnet only");
  signersFrom(d.signers.join(","));
  const ids = ["indexRelay", "checkRelay", "guard", "clock"].map(name => d.contracts[name]);
  if (!ids.every(id => StrKey.isValidContract(id)) || new Set(ids).size !== ids.length ||
      d.guard.primary !== ids[0] || d.guard.check !== ids[1] || d.guard.clock !== ids[3] ||
      !/^[a-f0-9]{64}$/.test(d.quorumSha256)) {
    throw new Error("Invalid deployment manifest");
  }
}

export function summarize(h, signers, maxAge) {
  const minute = t => Math.floor(Number(t) / 60);
  const total = minute(h.as_of) - minute(h.since) + 1;
  const age = t => Number(t) ? Number(h.as_of) - Number(t) : null;
  const confirmedAge = age(h.confirmed_at);
  const percent = count => Number((Number(count) / total * 100).toFixed(2));
  return {
    ledgerTimestamp: Number(h.as_of),
    observedMinutes: total,
    confirmedMinutes: Number(h.confirmed_minutes),
    confirmationPct: percent(h.confirmed_minutes),
    confirmationAgeSeconds: confirmedAge,
    confirmation: confirmedAge === null ? "waiting" : confirmedAge > maxAge ? "stale" : "fresh",
    operators: signers.map((key, i) => ({
      key, lastSeenSecondsAgo: age(h.last_seen[i]),
      participationPct: percent(h.active_minutes[i]),
      signedLatest: Boolean(h.participants & (1 << i)),
    })),
  };
}

async function openRelays(d, secret) {
  const server = new rpc.Server(d.rpcUrl);
  // Compare the manifest with on-chain code and configuration before signing anything.
  return Promise.all(keys.map(async key => {
    const id = d.contracts[key + "Relay"];
    if (sha(await server.getContractWasmByContractId(id)) !== d.quorumSha256) {
      throw new Error("Quorum bytecode mismatch: " + key);
    }
    const relay = await client(d, id, secret);
    const cfg = (await relay.config()).result;
    if (cfg.signers.join() !== d.signers.join() || cfg.symbols.join() !== SYMBOLS.join() ||
        cfg.source !== SOURCES[key].name) throw new Error("Quorum configuration mismatch: " + key);
    return { key, relay };
  }));
}

async function status(d, relays) {
  const results = await Promise.all(relays.map(async ({ key, relay }) => [
    key, summarize((await relay.health()).result, d.signers, d.guard.max_age),
  ]));
  const report = Object.fromEntries(results);
  if (results.every(([, h]) => h.confirmation !== "waiting")) {
    const guard = await client(d, d.contracts.guard);
    const v = (await guard.verdict({ assets: SYMBOLS })).result;
    report.guard = { reason: v.reason, maxGapBps: v.max_gap_bps };
  }
  console.log(JSON.stringify(report, null, 2));
  if (results.some(([, h]) => h.confirmation !== "fresh")) process.exitCode = 2;
}

export async function observe(relay, read) {
  // An upper bound of "now" from the most recent closed ledger avoids both local
  // clock skew and attributing a later send time to the read.
  const observed_at = (await relay.health()).result.as_of;
  const rows = await read();
  const posts = rows.map(r => ({ asset: r.symbol, price: r.price, source_time: r.sourceTime, round: r.round }));
  return { observed_at, posts };
}

async function submit({ key, relay, evm }, signer) {
  const snap = await observe(relay, () => readLatest(evm, SOURCES[key].feeds));
  const tx = await relay.post({ signer, ...snap });
  const sent = await pad(tx).signAndSend();
  if (sent.getTransactionResponse?.status !== "SUCCESS") throw new Error("Post did not finalize");
  console.log(new Date().toISOString(), key, sent.result ? "confirmed" : "vote",
    sent.sendTransactionResponse.hash);
}

async function main(command) {
  if (!command || command === "--help") {
    console.log("node tools/quorum.mjs deploy|status|once|run   # see docs/quorum.md");
    return;
  }
  if (command === "deploy") return deploy();
  if (!["status", "once", "run"].includes(command)) {
    throw new Error("Usage: node tools/quorum.mjs deploy|status|once|run");
  }
  const d = JSON.parse(readFileSync(file, "utf8"));
  validateDeployment(d);
  if (process.env.STELLAR_RPC_URL) d.rpcUrl = process.env.STELLAR_RPC_URL;
  if (command === "status") return status(d, await openRelays(d));
  const secret = process.env.QUORUM_SECRET;
  if (!secret || !StrKey.isValidEd25519SecretSeed(secret)) throw new Error("Missing or invalid QUORUM_SECRET");
  const signer = Keypair.fromSecret(secret).publicKey();
  const index = d.signers.indexOf(signer);
  if (index < 0) throw new Error("This account is not a quorum member");
  const relays = await openRelays(d, secret);
  await Promise.all(relays.map(async s => {
    s.evm = clientFor(SOURCES[s.key]);
    await checkFeeds(s.evm, SOURCES[s.key].feeds);
  }));
  // Stagger operators and serialize an operator's two sends (one sequence number
  // stream). Re-read every cycle, never re-sign an old snapshot with a new time.
  if (command === "run") await sleep((index * 10000 - Date.now() % 30000 + 30000) % 30000);
  do {
    const start = Date.now();
    for (const s of relays) {
      try {
        await submit(s, signer);
      } catch {
        // RPC errors can contain private URLs. Keep process logs to the feed name.
        console.error(new Date().toISOString(), s.key, "read or post failed");
        if (command === "once") process.exitCode = 1;
      }
    }
    if (command === "once") return;
    await sleep(Math.max(1000, 30000 - (Date.now() - start)));
  } while (true);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2]).catch(err => {
    const message = String(err.message).split("\n")[0].replace(/https?:\/\/\S+/g, "[RPC]");
    console.error(message.replace(/S[A-Z2-7]{55}/g, "[redacted]"));
    process.exitCode = 1;
  });
}
