// The user's account. Three kinds, same flow:
//   passkey: a smart-account contract controlled by a passkey (Face ID, Touch ID, Windows Hello),
//            made with Stellar's Smart Account Kit. No seed phrase.
//   wallet:  the user's own Stellar wallet (Varial, formerly Freighter; LOBSTR, xBull, MetaMask, ...) through
//            Stellar Wallets Kit. It signs every transaction and pays its own (testnet) fees.
//   key:     a plain testnet key kept in this browser, for devices without passkeys.
// A throwaway testnet fee account in this browser, funded by Friendbot, pays the network fees for
// passkey and key accounts and buys the test USDC. It holds only test XLM and cannot move the
// user's money.
//
// Dollars are Circle's testnet USDC. The fee account buys it on the Stellar DEX with its test XLM
// (Friendbot gives 10,000, about twenty refills of $1,000) and hands it to the user.
import { Asset, Networks, Keypair, Operation, Transaction, TransactionBuilder, contract } from "@stellar/stellar-sdk";
import type { SmartAccountKit } from "smart-account-kit";
import { BLEND, C, DEPLOY, padAssembled, padTx, reader, server } from "./chain";

// Smart Account Kit testnet deployment (stellar-accounts v0.8.0 account, WebAuthn verifier),
// from the kit's demo/.env.example.
const ACCOUNT_WASM_HASH = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const WEBAUTHN_VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";

const FEE_KEY = "orbit7.fee";
const KIND_KEY = "orbit7.kind";
const WALLET_KEY = "orbit7.wallet";

export type Kind = "passkey" | "key" | "wallet";
/* eslint-disable @typescript-eslint/no-explicit-any */
type Tx = any;
export type Writers = { at: (contractId: string) => Promise<any>; vault: any; usd: any; pool: any };
export type Account = {
  kind: Kind;
  address: string;
  /** Build a call with the given clients, have the user approve it, submit; returns the tx hash. */
  send: (build: (w: Writers) => Promise<Tx>) => Promise<string>;
  /** $1,000 of testnet USDC, bought on the Stellar DEX by the fee account; the owner signs nothing. */
  refill: () => Promise<string>;
  /** Opt-in, fixed testnet-only transfer to this passkey account. */
  testXlm?: () => Promise<string>;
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

type Signer = (xdr: string) => Promise<{ signedTxXdr: string; signerAddress?: string }>;

async function writers(kp: Keypair): Promise<Writers> {
  return writersFor(kp.publicKey(), contract.basicNodeSigner(kp, DEPLOY.passphrase).signTransaction);
}

async function writersFor(publicKey: string, signTransaction: Signer): Promise<Writers> {
  const opts = (contractId: string) => ({
    contractId,
    networkPassphrase: DEPLOY.passphrase,
    rpcUrl: DEPLOY.rpcUrl,
    publicKey,
    signTransaction,
  });
  const [vault, usd, pool] = await Promise.all([
    contract.Client.from(opts(C.vault)),
    contract.Client.from(opts(C.usd)),
    contract.Client.from(opts(BLEND.pool)),
  ]);
  return { vault, usd, pool, at: (id) => contract.Client.from(opts(id)) };
}

const hashOf = (sent: Tx): string => sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";

// The passkey kit is about a third of the app's code and only signs, so it loads after the first
// paint: the sign-up card asks for it as soon as it shows (preloadKit), and makeKit waits for it.
let kitModule: Promise<typeof import("smart-account-kit")> | null = null;
export const preloadKit = () => (kitModule ??= import("smart-account-kit"));

async function makeKit(fee: Keypair) {
  const { IndexedDBStorage, SmartAccountKit } = await preloadKit();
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

/** Sign a classic transaction with `sign`, submit it and wait for it. */
async function submitClassic(tx: Transaction, sign: Signer, what: string): Promise<string> {
  const signed = TransactionBuilder.fromXDR((await sign(tx.toXDR())).signedTxXdr, DEPLOY.passphrase);
  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR") throw new Error(`Could not ${what}. Try again.`);
  const r = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (r.status !== "SUCCESS") throw new Error(`Could not ${what}. Try again.`);
  return sent.hash;
}

/** Add trustlines a G account lacks (one signature for all of them). */
async function trust(address: string, assets: Asset[], sign: Signer): Promise<void> {
  const acct = await fetch(`${HORIZON}/accounts/${address}`).then((r) => r.json());
  const has = (a: Asset) =>
    (acct.balances ?? []).some((b: { asset_code?: string; asset_issuer?: string }) => b.asset_code === a.code && b.asset_issuer === a.issuer);
  const missing = assets.filter((a) => !has(a));
  if (!missing.length) return;
  const b = new TransactionBuilder(await server.getAccount(address), { fee: "10000", networkPassphrase: DEPLOY.passphrase });
  for (const a of missing) b.addOperation(Operation.changeTrust({ asset: a }));
  await submitClassic(b.setTimeout(120).build(), sign, "add the trustline");
}

/** Blend's testnet USDC, a classic asset (its SAC's name is CODE:ISSUER). */
async function blendUsdc(): Promise<Asset> {
  const [code, issuer] = String((await (await reader(BLEND.usdc)).name()).result).split(":");
  return new Asset(code, issuer);
}

function keyAccount(kp: Keypair, w: Writers): Account {
  return {
    kind: "key",
    address: kp.publicKey(),
    send: async (build) => hashOf(await padAssembled(await build(w)).signAndSend()),
    refill: () => buyUsdc(kp),
    refillsLeft: () => refillsLeft(kp.publicKey()),
    settle: () => settle(w),
    blendReady: async () => trust(kp.publicKey(), [await blendUsdc()], contract.basicNodeSigner(kp, DEPLOY.passphrase).signTransaction),
  };
}

function passkeyAccount(kit: SmartAccountKit, fee: Keypair, w: Writers): Account {
  return {
    kind: "passkey",
    address: kit.contractId!,
    testXlm: async () => {
      if (DEPLOY.passphrase !== Networks.TESTNET || !kit.contractId) throw Error("Testnet passkey required");
      const native = await w.at(Asset.native().contractId(Networks.TESTNET));
      const transfer = await native.transfer({from:fee.publicKey(),to:kit.contractId,amount:150_000_000n});
      return hashOf(await transfer.signAndSend());
    },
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

/* Stellar Wallets Kit, loaded only when someone picks "Wallet". */
type Kit = (typeof import("@creit.tech/stellar-wallets-kit/sdk"))["StellarWalletsKit"];
let kitReady: Promise<Kit> | null = null;
function walletKit(): Promise<Kit> {
  kitReady ??= (async () => {
    const [{ StellarWalletsKit }, { defaultModules }, { Networks, SwkAppDarkTheme }] = await Promise.all([
      import("@creit.tech/stellar-wallets-kit/sdk"),
      import("@creit.tech/stellar-wallets-kit/modules/utils"),
      import("@creit.tech/stellar-wallets-kit/types"),
    ]);
    StellarWalletsKit.init({
      modules: defaultModules(),
      network: Networks.TESTNET,
      // The app's own colours (styles.css) on the kit's dark theme.
      theme: {
        ...SwkAppDarkTheme,
        background: "#111118",
        "background-secondary": "#07070b",
        primary: "#fdda24",
        "primary-foreground": "#07070b",
        border: "#262633",
        shadow: "0 20px 60px rgba(0, 0, 0, 0.6)",
        "border-radius": "24px",
        "font-family": "Inter, system-ui, sans-serif",
      },
    });
    return StellarWalletsKit;
  })();
  return kitReady;
}

function walletAccount(kit: Kit, address: string, fee: Keypair, w: Writers, own: Writers): Account {
  const sign: Signer = (xdr) => kit.signTransaction(xdr, { networkPassphrase: DEPLOY.passphrase, address });
  return {
    kind: "wallet",
    address,
    send: async (build) => hashOf(await padAssembled(await build(own)).signAndSend()),
    refill: async () => {
      await buyUsdc(fee);
      const amount = BigInt(REFILL) * 10_000_000n;
      return hashOf(await (await w.usd.transfer({ from: fee.publicKey(), to: address, amount })).signAndSend());
    },
    refillsLeft: () => refillsLeft(fee.publicKey()),
    settle: () => settle(w),
    blendReady: async () => trust(address, [await blendUsdc()], sign),
  };
}

async function connectWallet(fee: Keypair, w: Writers, saved?: { id: string; address: string }): Promise<Account> {
  const kit = await walletKit();
  let address: string;
  if (saved) {
    kit.setWallet(saved.id);
    address = saved.address;
  } else {
    address = (await kit.authModal()).address;
    if (!(await exists(address))) {
      // A new testnet address: Friendbot gives it XLM for its own fees.
      const r = await fetch(`https://friendbot.stellar.org/?addr=${address}`);
      if (!r.ok && !(await exists(address))) throw new Error("Friendbot could not fund this wallet's testnet account. Try again.");
    }
    store.set(WALLET_KEY, JSON.stringify({ id: kit.selectedModule.productId, address }));
  }
  const sign: Signer = (xdr) => kit.signTransaction(xdr, { networkPassphrase: DEPLOY.passphrase, address });
  const acct = walletAccount(kit, address, fee, w, await writersFor(address, sign));
  // Circle's USDC needs a trustline on a G account before anyone can send it there.
  if (!saved) await trust(address, [USDC], sign);
  return acct;
}

/** The account saved in this browser, if any. Never prompts. */
export async function restore(): Promise<Account | null> {
  const kind = store.get(KIND_KEY) as Kind | null;
  const secret = store.get(FEE_KEY);
  if (!kind || !secret) return null;
  const fee = Keypair.fromSecret(secret);
  const w = await writers(fee);
  if (kind === "key") return keyAccount(fee, w);
  if (kind === "wallet") {
    const saved = JSON.parse(store.get(WALLET_KEY) ?? "null");
    return saved ? connectWallet(fee, w, saved).catch(() => null) : null;
  }
  const kit = await makeKit(fee);
  const ok = await kit.connectWallet().catch(() => null);
  return ok && kit.contractId ? passkeyAccount(kit, fee, w) : null;
}

// A loopback IP can be a secure context even though the browser will reject it
// as a WebAuthn relying-party domain. localhost supports passkeys.
export const passkeysSupported = () =>
  typeof window !== "undefined" && !!window.PublicKeyCredential && window.isSecureContext &&
  !/^(?:\d+\.){3}\d+$/.test(window.location.hostname) && !window.location.hostname.includes(":");

export const STEPS = ["Fee account", "Your account", "$1,000 USDC"];

/** Create an account and give it testnet USDC. `step(i)` reports progress through STEPS. */
export async function create(kind: Kind, step: (i: number) => void): Promise<Account> {
  step(0);
  const fee = await feeAccount();
  const w = await writers(fee);
  step(1);
  let acct: Account;
  if (kind === "passkey") {
    const kit = await makeKit(fee);
    const made = await kit.createWallet("Orbit7", `Orbit7 ${new Date().toISOString().slice(0, 10)}`, {
      autoSubmit: true,
      forceMethod: "rpc",
    });
    if (made.submitResult && !made.submitResult.success) throw new Error(made.submitResult.error?.message ?? "Could not create the account.");
    if (!kit.contractId) await kit.connectWallet({ contractId: made.contractId });
    acct = passkeyAccount(kit, fee, w);
  } else if (kind === "wallet") {
    acct = await connectWallet(fee, w);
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
  if (store.get(KIND_KEY) === "wallet") walletKit().then((k) => k.disconnect()).catch(() => null);
  store.del(KIND_KEY);
  store.del(FEE_KEY);
  store.del(WALLET_KEY);
}
