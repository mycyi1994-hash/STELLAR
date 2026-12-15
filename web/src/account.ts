// The user's account. Two kinds, same flow:
//   passkey: a smart-account contract controlled by a passkey (Face ID, Touch ID, Windows Hello),
//            made with Stellar's Smart Account Kit. No seed phrase.
//   key:     a plain testnet key kept in this browser, for devices without passkeys.
// Either way a throwaway testnet fee account in this browser, funded by Friendbot, pays the network
// fees, so the user never needs XLM. It holds only test XLM and cannot move the user's money.
//
// Dollars are Circle's testnet USDC. The fee account buys it on the Stellar DEX with its test XLM
// (Friendbot gives 10,000, about twenty refills of $1,000) and hands it to the user.
import { Asset, Keypair, Operation, TransactionBuilder, contract } from "@stellar/stellar-sdk";
import { IndexedDBStorage, SmartAccountKit } from "smart-account-kit";
import { BLEND, C, DEPLOY, padAssembled, padTx, reader, server } from "./chain";

// Smart Account Kit testnet deployment (stellar-accounts v0.8.0 account, WebAuthn verifier),
// from the kit's demo/.env.example.
const ACCOUNT_WASM_HASH = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const WEBAUTHN_VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";

const FEE_KEY = "orbit7.fee";
const KIND_KEY = "orbit7.kind";

export type Kind = "passkey" | "key";
/* eslint-disable @typescript-eslint/no-explicit-any */
type Tx = any;
export type Writers = { vault: any; usd: any; pool: any };
export type Account = {
  kind: Kind;
  address: string;
  /** Build a call with the given clients, have the user approve it, submit; returns the tx hash. */
  send: (build: (w: Writers) => Promise<Tx>) => Promise<string>;
  /** $1,000 of testnet USDC, bought on the Stellar DEX by the fee account; the owner signs nothing. */
  refill: () => Promise<string>;
  /** How many more refills the fee account's test XLM pays for, or null if unknown. */
  refillsLeft: () => Promise<number | null>;
  /** Fill ready orders now (anyone may); the fee account pays. Resolves to "" if none filled. */
  settle: () => Promise<string>;
  /** Ready to receive Blend's USDC: a key account needs a trustline; a passkey account does not. */
  blendReady: () => Promise<void>;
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
  const [vault, usd, pool] = await Promise.all([
    contract.Client.from(opts(C.vault)),
    contract.Client.from(opts(C.usd)),
    contract.Client.from(opts(BLEND.pool)),
  ]);
  return { vault, usd, pool };
}

const hashOf = (sent: Tx): string => sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";

function makeKit(fee: Keypair) {
  const kit = new SmartAccountKit({
    rpcUrl: DEPLOY.rpcUrl,
    networkPassphrase: DEPLOY.passphrase,
    accountWasmHash: ACCOUNT_WASM_HASH,
    webauthnVerifierAddress: WEBAUTHN_VERIFIER,
    storage: new IndexedDBStorage(),
    deployerSecret: fee.secret(),
    rpName: "Orbit7",
  });
  // The kit re-simulates once the passkey has signed and sizes the transaction to that simulation
  // exactly; give it the same margin as every other transaction (see padData).
  // signResimulateAndPrepare is private in the kit's types, so it is reached through a cast.
  const k = kit as unknown as { signResimulateAndPrepare: (...a: unknown[]) => Promise<Parameters<typeof padTx>[0]> };
  const prepare = k.signResimulateAndPrepare.bind(kit);
  k.signResimulateAndPrepare = async (...args: unknown[]) => padTx(await prepare(...args));
  return kit;
}

const REFILL = 1000;
const USDC = new Asset(DEPLOY.usdc.code, DEPLOY.usdc.issuer);
const HORIZON = "https://horizon-testnet.stellar.org";

/** Buy REFILL USDC with the fee account's XLM on the Stellar DEX (trustline included). */
async function buyUsdc(fee: Keypair): Promise<string> {
  const tx = new TransactionBuilder(await server.getAccount(fee.publicKey()), { fee: "10000", networkPassphrase: DEPLOY.passphrase })
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: "2500",
        destination: fee.publicKey(),
        destAsset: USDC,
        destAmount: String(REFILL),
        path: [],
      }),
    )
    .setTimeout(60)
    .build();
  tx.sign(fee);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("Could not buy test USDC on the Stellar DEX. Try again.");
  const r = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (r.status !== "SUCCESS") throw new Error("The DEX did not fill the USDC purchase. Try again later.");
  return sent.hash;
}

async function refillsLeft(fee: string): Promise<number | null> {
  try {
    const [acct, paths] = await Promise.all([
      fetch(`${HORIZON}/accounts/${fee}`).then((r) => r.json()),
      fetch(
        `${HORIZON}/paths/strict-receive?source_assets=native&destination_asset_type=credit_alphanum4&destination_asset_code=${USDC.code}&destination_asset_issuer=${USDC.issuer}&destination_amount=${REFILL}`,
      ).then((r) => r.json()),
    ]);
    const xlm = Number(acct.balances?.find((b: { asset_type: string }) => b.asset_type === "native")?.balance ?? 0);
    const cost = Math.min(...(paths._embedded?.records ?? []).map((p: { source_amount: string }) => Number(p.source_amount)));
    return Number.isFinite(cost) && cost > 0 ? Math.max(0, Math.floor((xlm - 10) / (cost * 1.02))) : null;
  } catch {
    return null;
  }
}

async function settle(w: Writers): Promise<string> {
  const tx = await w.vault.settle({ max: 10 });
  if (!(Number(tx.result) > 0)) return ""; // nothing ready: the simulation filled nothing
  return hashOf(await padAssembled(tx).signAndSend());
}

/** Add a trustline for Blend's testnet USDC (a classic asset) to a key account, once. */
async function trustBlendUsdc(kp: Keypair): Promise<void> {
  const [code, issuer] = String((await (await reader(BLEND.usdc)).name()).result).split(":");
  const acct = await fetch(`${HORIZON}/accounts/${kp.publicKey()}`).then((r) => r.json());
  if ((acct.balances ?? []).some((b: { asset_code?: string; asset_issuer?: string }) => b.asset_code === code && b.asset_issuer === issuer)) return;
  const tx = new TransactionBuilder(await server.getAccount(kp.publicKey()), { fee: "10000", networkPassphrase: DEPLOY.passphrase })
    .addOperation(Operation.changeTrust({ asset: new Asset(code, issuer) }))
    .setTimeout(60)
    .build();
  tx.sign(kp);
  const r = await server.pollTransaction((await server.sendTransaction(tx)).hash, { attempts: 30 });
  if (r.status !== "SUCCESS") throw new Error("Could not add the Blend USDC trustline. Try again.");
}

function keyAccount(kp: Keypair, w: Writers): Account {
  return {
    kind: "key",
    address: kp.publicKey(),
    send: async (build) => hashOf(await padAssembled(await build(w)).signAndSend()),
    refill: () => buyUsdc(kp),
    refillsLeft: () => refillsLeft(kp.publicKey()),
    settle: () => settle(w),
    blendReady: () => trustBlendUsdc(kp),
  };
}

function passkeyAccount(kit: SmartAccountKit, fee: Keypair, w: Writers): Account {
  return {
    kind: "passkey",
    address: kit.contractId!,
    send: async (build) => {
      const tx = await build(w); // simulated first: a refusal shows before any passkey prompt
      const r = await kit.signAndSubmit(tx, { forceMethod: "rpc" });
      if (!r.success) throw new Error(r.error?.message ?? "The transaction failed.");
      return r.hash;
    },
    refill: async () => {
      await buyUsdc(fee);
      const amount = BigInt(REFILL) * 10_000_000n;
      return hashOf(await (await w.usd.transfer({ from: fee.publicKey(), to: kit.contractId!, amount })).signAndSend());
    },
    refillsLeft: () => refillsLeft(fee.publicKey()),
    settle: () => settle(w),
    blendReady: async () => {}, // a contract account holds any token without a trustline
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
  return ok && kit.contractId ? passkeyAccount(kit, fee, w) : null;
}

export const passkeysSupported = () => typeof window !== "undefined" && !!window.PublicKeyCredential && window.isSecureContext;

export const STEPS = ["Fee account", "Your account", "$1,000 USDC"];

/** Create an account and give it testnet USDC. `step(i)` reports progress through STEPS. */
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
    acct = passkeyAccount(kit, fee, w);
  } else {
    acct = keyAccount(fee, w);
  }
  store.set(KIND_KEY, kind);
  step(2);
  // The fee account buys the USDC and sends it; the receiver signs nothing.
  await acct.refill();
  step(3);
  return acct;
}

/** Forget the account on this device. */
export function forget() {
  store.del(KIND_KEY);
  store.del(FEE_KEY);
}
