// The user's account. Two kinds, same flow:
//   passkey: a smart-account contract controlled by a passkey (Face ID, Touch ID, Windows Hello),
//            made with Stellar's Smart Account Kit. No seed phrase.
//   key:     a plain testnet key kept in this browser, for devices without passkeys.
// Either way a throwaway testnet fee account in this browser, funded by Friendbot, pays the network
// fees, so the user never needs XLM. It holds only test XLM and cannot move the user's money.
import { Keypair, contract } from "@stellar/stellar-sdk";
import { IndexedDBStorage, SmartAccountKit } from "smart-account-kit";
import { C, DEPLOY, server } from "./chain";

// Smart Account Kit testnet deployment (stellar-accounts v0.8.0 account, WebAuthn verifier),
// from the kit's demo/.env.example.
const ACCOUNT_WASM_HASH = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const WEBAUTHN_VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";

const FEE_KEY = "orbit7.fee";
const KIND_KEY = "orbit7.kind";

export type Kind = "passkey" | "key";
/* eslint-disable @typescript-eslint/no-explicit-any */
type Tx = any;
export type Writers = { vault: any; usd: any };
export type Account = {
  kind: Kind;
  address: string;
  /** Build a call with the given clients, have the user approve it, submit; returns the tx hash. */
  send: (build: (w: Writers) => Promise<Tx>) => Promise<string>;
  /** Today's test dollars from the faucet; the fee account asks, the owner signs nothing. */
  refill: () => Promise<string>;
};

const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode: the account lasts for this tab only */
    }
  },
  del: (k: string) => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  },
};

async function exists(addr: string) {
  try {
    await server.getAccount(addr);
    return true;
  } catch {
    return false;
  }
}

/** The fee account of this browser, created and funded by Friendbot if needed. */
async function feeAccount(): Promise<Keypair> {
  const saved = store.get(FEE_KEY);
  const kp = saved ? Keypair.fromSecret(saved) : Keypair.random();
  if (!saved) store.set(FEE_KEY, kp.secret());
  if (!(await exists(kp.publicKey()))) {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
    if (!r.ok && !(await exists(kp.publicKey()))) throw new Error("Friendbot could not fund a fee account. Try again.");
  }
  return kp;
}

async function writers(kp: Keypair): Promise<Writers> {
  const opts = (contractId: string) => ({
    contractId,
    networkPassphrase: DEPLOY.passphrase,
    rpcUrl: DEPLOY.rpcUrl,
    publicKey: kp.publicKey(),
    signTransaction: contract.basicNodeSigner(kp, DEPLOY.passphrase).signTransaction,
  });
  const [vault, usd] = await Promise.all([contract.Client.from(opts(C.vault)), contract.Client.from(opts(C.usd))]);
  return { vault, usd };
}

const hashOf = (sent: Tx): string => sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";

function makeKit(fee: Keypair) {
  return new SmartAccountKit({
    rpcUrl: DEPLOY.rpcUrl,
    networkPassphrase: DEPLOY.passphrase,
    accountWasmHash: ACCOUNT_WASM_HASH,
    webauthnVerifierAddress: WEBAUTHN_VERIFIER,
    storage: new IndexedDBStorage(),
    deployerSecret: fee.secret(),
    rpName: "Orbit7",
  });
}

const faucet = async (w: Writers, to: string) => hashOf(await (await w.usd.faucet({ to })).signAndSend());

function keyAccount(kp: Keypair, w: Writers): Account {
  return {
    kind: "key",
    address: kp.publicKey(),
    send: async (build) => hashOf(await (await build(w)).signAndSend()),
    refill: () => faucet(w, kp.publicKey()),
  };
}

function passkeyAccount(kit: SmartAccountKit, w: Writers): Account {
  return {
    kind: "passkey",
    address: kit.contractId!,
    send: async (build) => {
      const tx = await build(w); // simulated first: a refusal shows before any passkey prompt
      const r = await kit.signAndSubmit(tx, { forceMethod: "rpc" });
      if (!r.success) throw new Error(r.error?.message ?? "The transaction failed.");
      return r.hash;
    },
    refill: () => faucet(w, kit.contractId!),
  };
}

/** The account saved in this browser, if any. Never prompts. */
export async function restore(): Promise<Account | null> {
  const kind = store.get(KIND_KEY) as Kind | null;
  const secret = store.get(FEE_KEY);
  if (!kind || !secret) return null;
  const fee = Keypair.fromSecret(secret);
  const w = await writers(fee);
  if (kind === "key") return keyAccount(fee, w);
  const kit = makeKit(fee);
  const ok = await kit.connectWallet().catch(() => null);
  return ok && kit.contractId ? passkeyAccount(kit, w) : null;
}

export const passkeysSupported = () => typeof window !== "undefined" && !!window.PublicKeyCredential && window.isSecureContext;

export const STEPS = ["Fee account", "Your account", "$1,000 test dollars"];

/** Create an account and give it test dollars. `step(i)` reports progress through STEPS. */
export async function create(kind: Kind, step: (i: number) => void): Promise<Account> {
  step(0);
  const fee = await feeAccount();
  const w = await writers(fee);
  step(1);
  let acct: Account;
  if (kind === "passkey") {
    const kit = makeKit(fee);
    const made = await kit.createWallet("Orbit7", `Orbit7 ${new Date().toISOString().slice(0, 10)}`, {
      autoSubmit: true,
      forceMethod: "rpc",
    });
    if (made.submitResult && !made.submitResult.success) throw new Error(made.submitResult.error?.message ?? "Could not create the account.");
    if (!kit.contractId) await kit.connectWallet({ contractId: made.contractId });
    acct = passkeyAccount(kit, w);
  } else {
    acct = keyAccount(fee, w);
  }
  store.set(KIND_KEY, kind);
  step(2);
  // The faucet needs no signature from the receiver, so the fee account asks for it.
  await acct.refill();
  step(3);
  return acct;
}

/** Forget the account on this device. */
export function forget() {
  store.del(KIND_KEY);
  store.del(FEE_KEY);
}
