// Orbit7 NAV relayer.
//
// Reads latestRoundData() of the seven MAG7 NAV feeds on Base mainnet and posts all seven to the
// NavRelay contract on Stellar every tick, with each feed's own updatedAt and round id. A new round
// updates the price; an unchanged round is a heartbeat that refreshes checked_at, which the index
// vault requires to be recent (the feeds update on deviation, so a valid price can be hours old).
// The contract enforces that source times only move forward and that one post moves a price by at
// most its max_move_bps, so this process is trusted only to be live, not to be honest about time.
//
// Env: STELLAR_RPC_URL, STELLAR_NETWORK_PASSPHRASE, RELAY_CONTRACT_ID, RELAYER_SECRET (never logged),
//      BASE_RPC_URL (default https://mainnet.base.org), INTERVAL_SECONDS (loop mode, default 60).
import { createPublicClient, http } from "viem";
import { base } from "viem/chains";
import { Keypair, Networks, contract } from "@stellar/stellar-sdk";
import { FEEDS } from "./feeds.mjs";

const AGG_ABI = [
  {
    name: "latestRoundData",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "roundId", type: "uint80" },
      { name: "answer", type: "int256" },
      { name: "startedAt", type: "uint256" },
      { name: "updatedAt", type: "uint256" },
      { name: "answeredInRound", type: "uint80" },
    ],
  },
  { name: "decimals", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
];

const DESC_ABI = [{ name: "description", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] }];

const env = (k, d) => {
  const v = process.env[k] ?? d;
  if (v === undefined || v === "") throw new Error(`missing env ${k}`);
  return v;
};

const args = new Set(process.argv.slice(2));
const DRY = args.has("--dry");
const LOOP = args.has("--loop");

const baseClient = createPublicClient({ chain: base, transport: http(env("BASE_RPC_URL", "https://mainnet.base.org")) });

let checked = false;
async function checkDescriptions() {
  const res = await baseClient.multicall({
    contracts: FEEDS.map((f) => ({ address: f.feed, abi: DESC_ABI, functionName: "description" })),
    allowFailure: false,
  });
  FEEDS.forEach((f, i) => {
    if (res[i] !== f.description) throw new Error(`${f.symbol}: feed describes itself as "${res[i]}"`);
  });
  checked = true;
}

export async function readFeeds() {
  if (!checked) await checkDescriptions();
  const calls = FEEDS.flatMap((f) => [
    { address: f.feed, abi: AGG_ABI, functionName: "latestRoundData" },
    { address: f.feed, abi: AGG_ABI, functionName: "decimals" },
  ]);
  const res = await baseClient.multicall({ contracts: calls, allowFailure: false });
  return FEEDS.map((f, i) => {
    const [roundId, answer, , updatedAt] = res[2 * i];
    const decimals = res[2 * i + 1];
    if (decimals !== 8) throw new Error(`${f.symbol}: expected 8 decimals, got ${decimals}`);
    if (answer <= 0n) throw new Error(`${f.symbol}: non-positive answer ${answer}`);
    return { symbol: f.symbol, price: answer, sourceTime: updatedAt, round: roundId };
  });
}

async function relayClient() {
  const kp = Keypair.fromSecret(env("RELAYER_SECRET"));
  return contract.Client.from({
    contractId: env("RELAY_CONTRACT_ID"),
    networkPassphrase: env("STELLAR_NETWORK_PASSPHRASE", Networks.TESTNET),
    rpcUrl: env("STELLAR_RPC_URL", "https://soroban-testnet.stellar.org"),
    publicKey: kp.publicKey(),
    signTransaction: contract.basicNodeSigner(kp, env("STELLAR_NETWORK_PASSPHRASE", Networks.TESTNET)).signTransaction,
  });
}

let client;

async function tick() {
  const reads = await readFeeds();
  const line = reads.map((r) => `${r.symbol} ${(Number(r.price) / 1e8).toFixed(2)} @${new Date(Number(r.sourceTime) * 1000).toISOString().slice(11, 19)}`).join("  ");
  if (DRY) {
    console.log(new Date().toISOString(), "read", line);
    return;
  }
  client ??= await relayClient();
  const stored = (await client.quotes({ assets: FEEDS.map((f) => f.symbol) }).catch(() => null))?.result;
  const fresh = reads.filter((r, i) => {
    const s = Array.isArray(stored) ? stored[i] : null;
    return !s || BigInt(s.source_time) < r.sourceTime;
  });
  const posts = reads.map((r) => ({ asset: r.symbol, price: r.price, source_time: r.sourceTime, round: r.round }));
  const tx = await client.post({ posts });
  const sent = await tx.signAndSend();
  const hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash;
  console.log(new Date().toISOString(), fresh.length ? `new ${fresh.map((r) => r.symbol).join(",")}` : "heartbeat", hash ?? "", "|", line);
}

if (LOOP) {
  const every = Number(env("INTERVAL_SECONDS", "60")) * 1000;
  for (;;) {
    await tick().catch((e) => console.error(new Date().toISOString(), "tick failed:", e?.message ?? e));
    await new Promise((r) => setTimeout(r, every));
  }
} else {
  await tick();
}
