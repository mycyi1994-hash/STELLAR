// Stellar side of the relayer: the deployment record and typed contract clients.
import { readFileSync } from "node:fs";
import { Asset, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, contract, rpc } from "@stellar/stellar-sdk";

const here = new URL("../deployments/testnet.json", import.meta.url);

/** Contract ids and network of the testnet deployment; env vars override for another deployment. */
export function deployment() {
  const d = JSON.parse(readFileSync(here, "utf8"));
  return {
    ...d,
    rpcUrl: process.env.STELLAR_RPC_URL || d.rpcUrl,
    passphrase: process.env.STELLAR_NETWORK_PASSPHRASE || d.passphrase,
    contracts: {
      ...d.contracts,
      indexRelay: process.env.INDEX_RELAY_ID || d.contracts.indexRelay,
      checkRelay: process.env.CHECK_RELAY_ID || d.contracts.checkRelay,
      backupRelay: process.env.BACKUP_RELAY_ID || d.contracts.backupRelay,
      vault: process.env.VAULT_ID || d.contracts.vault,
      guard: process.env.GUARD_ID || d.contracts.guard,
      clock: process.env.CLOCK_ID || d.contracts.clock,
    },
  };
}

/** A client for one contract. With a secret it can send transactions; without, only read. */
export function client(d, contractId, secret) {
  const opts = { contractId, networkPassphrase: d.passphrase, rpcUrl: d.rpcUrl };
  if (secret) {
    const kp = Keypair.fromSecret(secret);
    opts.publicKey = kp.publicKey();
    opts.signTransaction = contract.basicNodeSigner(kp, d.passphrase).signTransaction;
  }
  return contract.Client.from(opts);
}

/**
 * A resource margin for a simulated call: under load the vault's order queue changes between
 * simulation and inclusion, and a transaction sized exactly to its simulation then fails with
 * RESOURCE_LIMIT_EXCEEDED (found by tools/stress.mjs). Unused resource fee is refunded.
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
  b.setResourceFee(String((BigInt(x.resourceFee) * 3n) / 2n));
  tx.simulationTransactionData = b.build();
  return tx;
}

/** Send a prepared call and return its hash, throwing with the contract error if it failed. */
export async function send(tx) {
  const sent = await pad(tx).signAndSend();
  return sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
}

export const explorer = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

/** Fund a new testnet account with 10,000 test XLM. */
export async function friendbot(address) {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${address}`);
  if (!r.ok) throw new Error(`Friendbot: HTTP ${r.status}`);
}

/**
 * Buy `dollars` of Circle's testnet USDC on the Stellar DEX with test XLM, for the account of `kp`
 * (adding the USDC trustline if needed). Pays at most `maxXlm`. Returns the transaction hash.
 */
export async function buyUsdc(d, kp, dollars, maxXlm = dollars * 2.5) {
  const server = new rpc.Server(d.rpcUrl);
  const usdc = new Asset(d.usdc.code, d.usdc.issuer);
  const me = kp.publicKey();
  const horizon = await (await fetch(`https://horizon-testnet.stellar.org/accounts/${me}`)).json();
  const trusted = (horizon.balances ?? []).some((b) => b.asset_code === d.usdc.code && b.asset_issuer === d.usdc.issuer);
  // A max fee of 0.2 XLM: testnet fees surge (on 21 Dec a purchase at 0.001 XLM was never included).
  const b = new TransactionBuilder(await server.getAccount(me), { fee: "2000000", networkPassphrase: d.passphrase });
  if (!trusted) b.addOperation(Operation.changeTrust({ asset: usdc }));
  b.addOperation(
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: String(maxXlm),
      destination: me,
      destAsset: usdc,
      destAmount: String(dollars),
      path: [],
    }),
  );
  const tx = b.setTimeout(60).build();
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") {
    throw new Error(`USDC purchase refused: ${xdrResultName(sent.errorResult) || "error"}`);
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
