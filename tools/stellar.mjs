// Stellar side of the relayer: the deployment record and typed contract clients.
import { readFileSync } from "node:fs";
import { BID, offer } from "./fee.mjs";
import { Asset, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, contract, rpc } from "@stellar/stellar-sdk";

const here = new URL("../deployments/testnet.json", import.meta.url);

/** The testnet deployment's record, on the RPC endpoint of STELLAR_RPC_URL if that is set. */
export function deployment() {
  const d = JSON.parse(readFileSync(here, "utf8"));
  return { ...d, rpcUrl: process.env.STELLAR_RPC_URL || d.rpcUrl };
}

/** The public RPC is busy: HTTP 429 or 503, or its own answer "preflight queue full; retry later". */
export const busy = (answer) => [429, 503].includes(answer?.status) || answer?.data?.error?.code === -32004;

/**
 * What an RPC client does with an answer, and with a failure: a busy one is asked again after 1, 3
 * and 8 seconds, and what the RPC said last is the outcome. Asking twice is safe for a transaction
 * too: it has one hash, and the network takes it once.
 */
export function patient(again, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const ask = async (config, last) => {
    for (const ms of [1000, 3000, 8000]) {
      await wait(ms);
      try {
        const answer = await again(config);
        if (!busy(answer)) return answer;
        last = () => answer;
      } catch (e) {
        if (!busy(e?.response)) throw e;
        last = () => {
          throw e;
        };
      }
    }
    return last();
  };
  const answered = async (answer) => (busy(answer) && answer.config ? ask(answer.config, () => answer) : answer);
  const failed = async (error) => {
    const config = error?.config ?? error?.response?.config;
    if (!busy(error?.response) || !config) throw error;
    return ask(config, () => {
      throw error;
    });
  };
  return [answered, failed];
}

const servers = new Map();
/** The one RPC server for an endpoint, which asks again when the endpoint is busy. */
export function serverFor(rpcUrl) {
  if (!servers.has(rpcUrl)) {
    const server = new rpc.Server(rpcUrl);
    server.httpClient.interceptors.response.use(...patient((config) => server.httpClient.defaults.adapter(config)));
    servers.set(rpcUrl, server);
  }
  return servers.get(rpcUrl);
}

/** A client for one contract. With a secret it can send transactions; without, only read. */
export function client(d, contractId, secret) {
  const opts = { contractId, networkPassphrase: d.passphrase, rpcUrl: d.rpcUrl, server: serverFor(d.rpcUrl) };
  if (secret) {
    opts.fee = BID;
    const kp = Keypair.fromSecret(secret);
    opts.publicKey = kp.publicKey();
    opts.signTransaction = contract.basicNodeSigner(kp, d.passphrase).signTransaction;
  }
  return contract.Client.from(opts);
}

/**
 * A resource margin for a simulated call: under load the vault's order queue changes between
 * simulation and inclusion, and a transaction sized exactly to its simulation then fails with
 * RESOURCE_LIMIT_EXCEEDED. Unused resource fee is refunded.
 */
export function pad(tx) {
  void tx.simulationData; // simulates if needed and caches the transaction data
  const b = new SorobanDataBuilder(tx.simulationTransactionData);
  const x = b.build();
  b.setResources(
    Math.ceil(Number(x.resources.instructions) * 1.25),
    Math.ceil(Number(x.resources.diskReadBytes) * 1.2) + 1000,
    Math.ceil(Number(x.resources.writeBytes) * 1.2) + 1000,
  );
  b.setResourceFee(String(offer(BigInt(x.resourceFee))));
  tx.simulationTransactionData = b.build();
  return tx;
}

/** How often a transaction no ledger has taken yet is handed to the network again. */
const AGAIN = 20_000;
/**
 * Send a prepared call and return its hash, throwing with the contract error if it failed. A node may
 * drop a transaction it had said was pending (28 Dec 2026: one of a scenario's was never included and
 * its run waited five minutes for nothing), so until there is a result the same signed transaction is
 * sent again. That is safe: it has one hash and one sequence number, and the network takes it once.
 */
export async function send(tx) {
  let sent;
  let timer;
  try {
    sent = await pad(tx).signAndSend({
      watcher: {
        onSubmitted: () => { timer = setInterval(() => void tx.server.sendTransaction(tx.signed).catch(() => {}), AGAIN); },
      },
    });
  } finally {
    clearInterval(timer);
  }
  return sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
}

/** Send a `contract.Client.deploy` and return the new contract's client, whose calls bid what the
 *  deploy did: the SDK keeps the deploy's fee to itself and gives the client its own 100 stroops. */
export async function deployed(tx) {
  const c = (await tx.signAndSend()).result;
  c.options.fee = BID;
  return c;
}

export const explorer = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

/** Fund a new testnet account with 10,000 test XLM. */
export async function friendbot(address) {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${address}`);
  if (!r.ok) throw new Error(`Friendbot: HTTP ${r.status}`);
}

/**
 * Buy `dollars` of Circle's testnet USDC on the Stellar DEX with test XLM, for the account of `kp`
 * (adding the USDC trustline if needed). Pays at most 5% over what the DEX asks now. Returns the
 * transaction hash.
 */
export async function buyUsdc(d, kp, dollars) {
  const server = serverFor(d.rpcUrl);
  const usdc = new Asset(d.usdc.code, d.usdc.issuer);
  const me = kp.publicKey();
  const horizon = await (await fetch(`https://horizon-testnet.stellar.org/accounts/${me}`)).json();
  // An offer to pay more than the account holds is never included, and no error says so.
  const ask = `source_assets=native&destination_asset_type=credit_alphanum4&destination_asset_code=${d.usdc.code}&destination_asset_issuer=${d.usdc.issuer}&destination_amount=${dollars}`;
  const paths = (await (await fetch(`https://horizon-testnet.stellar.org/paths/strict-receive?${ask}`)).json())._embedded?.records ?? [];
  if (!paths.length) throw new Error(`nobody on the testnet DEX sells ${dollars} USDC now`);
  const most = Math.min(...paths.map((x) => Number(x.source_amount))) * 1.05;
  const has = Number((horizon.balances ?? []).find((b) => b.asset_type === "native")?.balance ?? 0);
  if (has < most + 5) throw new Error(`${dollars} USDC cost up to ${Math.ceil(most)} test XLM and ${me} has ${Math.floor(has)}`);
  const trusted = (horizon.balances ?? []).some((b) => b.asset_code === d.usdc.code && b.asset_issuer === d.usdc.issuer);
  // A max fee of 0.2 XLM: testnet fees surge (on 21 Dec a purchase at 0.001 XLM was never included).
  const b = new TransactionBuilder(await server.getAccount(me), { fee: "2000000", networkPassphrase: d.passphrase });
  if (!trusted) b.addOperation(Operation.changeTrust({ asset: usdc }));
  b.addOperation(
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: most.toFixed(7),
      destination: me,
      destAsset: usdc,
      destAmount: String(dollars),
      path: [],
    }),
  );
  const tx = b.setTimeout(60).build();
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") {
    throw new Error(`USDC purchase refused: ${xdrResultName(sent.errorResult) || sent.status}`);
  }
  const r = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (r.status !== "SUCCESS") throw new Error(`USDC purchase failed: ${r.status} (is the testnet XLM/USDC pool still there?)`);
  return sent.hash;
}

/** The code of a transaction result: `tx_bad_seq`, `tx_failed`… under SDK 17's decoded XDR, or the
 *  enum name under the accessor-method form. Empty when there is none. */
export function xdrResultName(r) {
  if (!r) return "";
  try {
    const res = typeof r.result === "function" ? r.result() : r.result;
    if (typeof res?.switch === "function") return res.switch().name;
    return Object.keys(JSON.parse(JSON.stringify(res, (_, v) => (typeof v === "bigint" ? String(v) : v))) ?? {})[0] ?? "";
  } catch {
    return "";
  }
}
