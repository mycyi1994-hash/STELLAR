// Stellar side of the relayer: the deployment record and typed contract clients.
import { readFileSync } from "node:fs";
import { Keypair, contract } from "@stellar/stellar-sdk";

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
      vault: process.env.VAULT_ID || d.contracts.vault,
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

/** Send a prepared call and return its hash, throwing with the contract error if it failed. */
export async function send(tx) {
  const sent = await tx.signAndSend();
  return sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
}

export const explorer = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
