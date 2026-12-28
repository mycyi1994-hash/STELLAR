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
import { Asset, Networks, Keypair, Operation, Transaction, TransactionBuilder, contract, xdr } from "@stellar/stellar-sdk";
import { BID } from "./fee";
import type { SmartAccountKit } from "smart-account-kit";
import { ACCOUNT_KEYS, BLEND, C, DEPLOY, padAssembled, padTx, reader, server } from "./chain";
import { landed, patient } from "./retry";

// Smart Account Kit testnet deployment (stellar-accounts v0.8.0 account, WebAuthn verifier),
// from the kit's demo/.env.example.
const ACCOUNT_WASM_HASH = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const WEBAUTHN_VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";

const FEE_KEY = ACCOUNT_KEYS.fee;
const KIND_KEY = ACCOUNT_KEYS.kind;
const WALLET_KEY = "orbit7.wallet";
/** A passkey account's contract id, so a reload knows the account before the network answers. */
const PASSKEY_KEY = "orbit7.passkey";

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
  /** Fill ready orders now (anyone may); the fee account pays. Resolves to "" if none filled.
   * `vault`: another vault than sMAG7's (a basket's or a single stock's). */
  settle: (vault?: string) => Promise<string>;
  /** A call anyone may make, built with the given clients: the fee account pays and the owner signs
   * nothing. Returns the tx hash. */
  poke: (build: (w: Writers) => Promise<Tx>) => Promise<string>;
  /** Ready to receive Blend's USDC: a key account needs a trustline; a passkey account does not. */
  blendReady: () => Promise<void>;
  /** Whether this account cannot receive the dollars of a sell: a G account without a USDC trustline. */
  lacksUsdc: () => Promise<boolean>;
  /** Add that trustline (one signature); nothing to do when it is there. */
  usdcReady: () => Promise<void>;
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

/** Made on first use and kept; a failed attempt (a network blip) is dropped, so the next use retries. */
function lazy<T>(make: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => (p ??= make().catch((e) => {
    p = null;
    throw e;
  }));
}

/** The contract clients an account signs with. They fetch the contracts' specs, so they are made on
 * the first transaction, not when the account loads: a stored account never waits for the network. */
type LazyWriters = () => Promise<Writers>;

function writers(kp: Keypair): LazyWriters {
  return writersFor(kp.publicKey(), contract.basicNodeSigner(kp, DEPLOY.passphrase).signTransaction);
}

function writersFor(publicKey: string, signTransaction: Signer): LazyWriters {
  const opts = (contractId: string) => ({
    contractId,
    networkPassphrase: DEPLOY.passphrase,
    rpcUrl: DEPLOY.rpcUrl,
    server,
    publicKey,
    signTransaction,
    fee: BID,
  });
  return lazy(async () => {
    const [vault, usd, pool] = await Promise.all([
      contract.Client.from(opts(C.vault)),
      contract.Client.from(opts(C.usd)),
      contract.Client.from(opts(BLEND.pool)),
    ]);
    return { vault, usd, pool, at: (id) => contract.Client.from(opts(id)) };
  });
}

export const hashOf = (sent: Tx): string => landed(sent.getTransactionResponse) && (sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "");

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
    timeoutInSeconds: 60, // the kit's own 30 is six ledgers
  });
  // The kit simulates again, sends and waits through a server of its own: the same patience as ours.
  // Two clients the kit makes inside are not reached: the one that simulates, sends and waits for
  // the account's creation, and the account's own, asked only for a signer's or a policy's id that
  // a rule came back without.
  kit.rpc.httpClient.interceptors.response.use(...patient((config) => kit.rpc.httpClient.defaults.adapter!(config as never)));
  // The kit re-simulates once the passkey has signed and sizes the transaction to that simulation
  // exactly; give it the same margin as every other transaction (see padData).
  // signResimulateAndPrepare is private in the kit's types, so it is reached through a cast.
  const k = kit as unknown as { signResimulateAndPrepare: (...a: unknown[]) => Promise<Parameters<typeof padTx>[0]> };
  const prepare = k.signResimulateAndPrepare.bind(kit);
  k.signResimulateAndPrepare = async (...args: unknown[]) => padTx(await prepare(...args));
  // The transaction that creates the account is built by a client inside the kit, at the SDK's least
  // bid: it is given ours before it is signed. The kit signs first and submits what it signed, so a
  // bid raised any later is dropped, and a full ledger then leaves the new account out (docs/stress.md).
  type Made = { built?: Parameters<typeof padTx>[0]; simulationData: { transactionData: xdr.SorobanTransactionData } };
  const d = kit as unknown as { signWithDeployer: (tx: Made) => Promise<void> };
  const signDeployment = d.signWithDeployer.bind(kit);
  d.signWithDeployer = (tx) => {
    if (tx.built) tx.built = TransactionBuilder.cloneFrom(tx.built, { fee: BID, sorobanData: tx.simulationData.transactionData }).build();
    return signDeployment(tx);
  };
  return kit;
}

const REFILL = 1000;
const USDC = new Asset(DEPLOY.usdc.code, DEPLOY.usdc.issuer);
const HORIZON = "https://horizon-testnet.stellar.org";

/** Buy REFILL USDC with the fee account's XLM on the Stellar DEX (trustline included). */
async function buyUsdc(fee: Keypair): Promise<string> {
  const tx = new TransactionBuilder(await server.getAccount(fee.publicKey()), { fee: BID, networkPassphrase: DEPLOY.passphrase })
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
      server.getAccountEntry(fee),
      fetch(
        `${HORIZON}/paths/strict-receive?source_assets=native&destination_asset_type=credit_alphanum4&destination_asset_code=${USDC.code}&destination_asset_issuer=${USDC.issuer}&destination_amount=${REFILL}`,
      ).then((r) => r.json()),
    ]);
    const xlm = Number(acct.balance) / 1e7;
    const cost = Math.min(...(paths._embedded?.records ?? []).map((p: { source_amount: string }) => Number(p.source_amount)));
    return Number.isFinite(cost) && cost > 0 ? Math.max(0, Math.floor((xlm - 10) / (cost * 1.02))) : null;
  } catch {
    return null;
  }
}

/**
 * One transaction at a time from a source account. Each is built on the account's sequence number
 * as it is at that moment, so two built side by side claim the same number and the network refuses
 * the second. The page sends on its own (a pass for a standing order, a fill) while the owner
 * presses buttons, and for a passkey account both go out from the same fee account.
 */
const lines = new Map<string, Promise<unknown>>();
function inTurn<T>(source: string, job: () => Promise<T>): Promise<T> {
  const mine = (lines.get(source) ?? Promise.resolve()).then(job);
  lines.set(source, mine.catch(() => undefined));
  return mine;
}

async function settle(w: Writers, vault?: string): Promise<string> {
  const tx = await (vault ? await w.at(vault) : w.vault).settle({ max: 10 });
  if (!(Number(tx.result) > 0)) return ""; // nothing ready: the simulation filled nothing
  return hashOf(await padAssembled(tx).signAndSend());
}

/** Sign a classic transaction with `sign`, submit it and wait for it. */
export async function submitClassic(tx: Transaction, sign: Signer, what: string): Promise<string> {
  const signed = TransactionBuilder.fromXDR((await sign(tx.toXDR())).signedTxXdr, DEPLOY.passphrase);
  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR") throw new Error(`Could not ${what}. Try again.`);
  const r = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (r.status !== "SUCCESS") throw new Error(`Could not ${what}. Try again.`);
  return sent.hash;
}

/** The assets a G account has no trustline for, asked of the RPC like everything a transaction needs:
 *  Horizon is a second server, and signing in with a wallet and borrowing stopped while it was down. */
async function untrusted(address: string, assets: Asset[]): Promise<Asset[]> {
  const accountId = Keypair.fromPublicKey(address).xdrAccountId();
  const lines = assets.map((a) => xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId, asset: a.toTrustLineXDRObject() })));
  const { entries } = await server.getLedgerEntries(...lines);
  const has = new Set(entries.map((e) => e.key.toXDR("base64")));
  return assets.filter((_, i) => !has.has(lines[i].toXDR("base64")));
}

/** Add trustlines a G account lacks (one signature for all of them). */
async function trust(address: string, assets: Asset[], sign: Signer): Promise<void> {
  const missing = await untrusted(address, assets);
  if (!missing.length) return;
  const b = new TransactionBuilder(await server.getAccount(address), { fee: BID, networkPassphrase: DEPLOY.passphrase });
  for (const a of missing) b.addOperation(Operation.changeTrust({ asset: a }));
  await submitClassic(b.setTimeout(120).build(), sign, "add the trustline");
}

/** Blend's testnet USDC, a classic asset (its SAC's name is CODE:ISSUER). */
export async function blendUsdc(): Promise<Asset> {
  const [code, issuer] = String((await (await reader(BLEND.usdc)).name()).result).split(":");
  return new Asset(code, issuer);
}

function keyAccount(kp: Keypair, w: LazyWriters): Account {
  return {
    kind: "key",
    address: kp.publicKey(),
    send: (build) => inTurn(kp.publicKey(), async () => hashOf(await padAssembled(await build(await w())).signAndSend())),
    refill: () => inTurn(kp.publicKey(), () => buyUsdc(kp)),
    refillsLeft: () => refillsLeft(kp.publicKey()),
    settle: (vault) => inTurn(kp.publicKey(), async () => settle(await w(), vault)),
    poke: (build) => inTurn(kp.publicKey(), async () => hashOf(await padAssembled(await build(await w())).signAndSend())),
    blendReady: () => inTurn(kp.publicKey(), async () => trust(kp.publicKey(), [await blendUsdc()], contract.basicNodeSigner(kp, DEPLOY.passphrase).signTransaction)),
    lacksUsdc: async () => (await untrusted(kp.publicKey(), [USDC])).length > 0,
    usdcReady: () => inTurn(kp.publicKey(), () => trust(kp.publicKey(), [USDC], contract.basicNodeSigner(kp, DEPLOY.passphrase).signTransaction)),
  };
}

/** `kit` connects the passkey kit on first use; the address is known without it. */
function passkeyAccount(address: string, kit: () => Promise<SmartAccountKit>, fee: Keypair, w: LazyWriters): Account {
  return {
    kind: "passkey",
    address,
    testXlm: async () => {
      if (DEPLOY.passphrase !== Networks.TESTNET) throw Error("Testnet passkey required");
      return inTurn(fee.publicKey(), async () => {
        const native = await (await w()).at(Asset.native().contractId(Networks.TESTNET));
        const transfer = await native.transfer({ from: fee.publicKey(), to: address, amount: 150_000_000n });
        return hashOf(await transfer.signAndSend());
      });
    },
    send: async (build) => {
      const k = await kit();
      return inTurn(fee.publicKey(), async () => {
        const tx = await build(await w()); // simulated first: a refusal shows before any passkey prompt
        const r = await k.signAndSubmit(tx, { forceMethod: "rpc" });
        if (!r.success) throw new Error(r.error?.message ?? "The transaction failed.");
        return r.hash;
      });
    },
    refill: () => inTurn(fee.publicKey(), async () => {
      await buyUsdc(fee);
      const amount = BigInt(REFILL) * 10_000_000n;
      return hashOf(await (await (await w()).usd.transfer({ from: fee.publicKey(), to: address, amount })).signAndSend());
    }),
    refillsLeft: () => refillsLeft(fee.publicKey()),
    settle: (vault) => inTurn(fee.publicKey(), async () => settle(await w(), vault)),
    poke: (build) => inTurn(fee.publicKey(), async () => hashOf(await padAssembled(await build(await w())).signAndSend())),
    // a contract account holds any token without a trustline
    blendReady: async () => {},
    lacksUsdc: async () => false,
    usdcReady: async () => {},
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
        primary: "#e86100",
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

/** Signs with the wallet the user picked; a saved wallet (`id`) is selected in the kit on first use. */
function walletSigner(address: string, id?: string): Signer {
  const ready = lazy(async () => {
    const kit = await walletKit();
    if (id) kit.setWallet(id);
    return kit;
  });
  return async (xdr) => (await ready()).signTransaction(xdr, { networkPassphrase: DEPLOY.passphrase, address });
}

function walletAccount(address: string, sign: Signer, fee: Keypair, w: LazyWriters): Account {
  const own = writersFor(address, sign);
  return {
    kind: "wallet",
    address,
    send: (build) => inTurn(address, async () => hashOf(await padAssembled(await build(await own())).signAndSend())),
    refill: () => inTurn(fee.publicKey(), async () => {
      await buyUsdc(fee);
      const amount = BigInt(REFILL) * 10_000_000n;
      return hashOf(await (await (await w()).usd.transfer({ from: fee.publicKey(), to: address, amount })).signAndSend());
    }),
    refillsLeft: () => refillsLeft(fee.publicKey()),
    settle: (vault) => inTurn(fee.publicKey(), async () => settle(await w(), vault)),
    poke: (build) => inTurn(fee.publicKey(), async () => hashOf(await padAssembled(await build(await w())).signAndSend())),
    blendReady: async () => trust(address, [await blendUsdc()], sign),
    lacksUsdc: async () => (await untrusted(address, [USDC])).length > 0,
    usdcReady: async () => trust(address, [USDC], sign),
  };
}

/** Pick a wallet in the kit's modal, fund a new testnet address, add the USDC trustline. */
async function connectWallet(fee: Keypair, w: LazyWriters): Promise<Account> {
  const kit = await walletKit();
  const address = (await kit.authModal()).address;
  if (!(await exists(address))) {
    // A new testnet address: Friendbot gives it XLM for its own fees.
    const r = await fetch(`https://friendbot.stellar.org/?addr=${address}`);
    if (!r.ok && !(await exists(address))) throw new Error("Friendbot could not fund this wallet's testnet account. Try again.");
  }
  store.set(WALLET_KEY, JSON.stringify({ id: kit.selectedModule.productId, address }));
  const sign = walletSigner(address);
  // Circle's USDC needs a trustline on a G account before anyone can send it there.
  await trust(address, [USDC], sign);
  return walletAccount(address, sign, fee, w);
}

/** The saved passkey session, connected once per page (the kit checks it on chain). Resolves to
 * null when the device has no session for it; rejects on a network failure, and then retries. */
let savedKit: (() => Promise<SmartAccountKit | null>) | null = null;
function passkeyKit(fee: Keypair) {
  return (savedKit ??= lazy(async () => {
    const kit = await makeKit(fee);
    const ok = await kit.connectWallet();
    if (!ok || !kit.contractId) {
      store.del(PASSKEY_KEY); // the session ended: the next load does not show it as signed in
      return null;
    }
    store.set(PASSKEY_KEY, kit.contractId);
    return kit;
  }));
}
const connected = (fee: Keypair) => async () => {
  const kit = await passkeyKit(fee)();
  if (!kit) throw new Error("This passkey account is not available on this device.");
  return kit;
};

/** An account is saved in this browser (it may still be checking its passkey). */
export const saved = () => !!store.get(KIND_KEY) && !!store.get(FEE_KEY);

/**
 * The account saved in this browser, read from storage alone: no network, no prompt. A key or a
 * wallet account is complete; its contract clients are made on its first transaction. Returns
 * undefined for a passkey account this browser has not connected yet (call restore()).
 */
export function restoreNow(): Account | null | undefined {
  const kind = store.get(KIND_KEY) as Kind | null;
  const secret = store.get(FEE_KEY);
  if (!kind || !secret) return null;
  let fee: Keypair;
  try {
    fee = Keypair.fromSecret(secret);
  } catch {
    return null;
  }
  if (kind === "key") return keyAccount(fee, writers(fee));
  if (kind === "wallet") {
    let w: { id?: string; address?: string } | null = null;
    try {
      w = JSON.parse(store.get(WALLET_KEY) ?? "null");
    } catch {
      /* unreadable: no wallet */
    }
    return w?.id && w.address ? walletAccount(w.address, walletSigner(w.address, w.id), fee, writers(fee)) : null;
  }
  const id = store.get(PASSKEY_KEY);
  return id ? passkeyAccount(id, connected(fee), fee, writers(fee)) : undefined;
}

/**
 * The saved account, with a passkey's session checked on chain. Never prompts. Resolves to null
 * when there is no account; rejects when the network fails, so the caller can try again.
 */
export async function restore(): Promise<Account | null> {
  const now = restoreNow();
  if (now === null || (now && now.kind !== "passkey")) return now;
  const fee = Keypair.fromSecret(store.get(FEE_KEY)!);
  const kit = await passkeyKit(fee)();
  if (!kit?.contractId) return null;
  return now?.address === kit.contractId ? now : passkeyAccount(kit.contractId, async () => kit, fee, writers(fee));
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
  const w = writers(fee);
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
    if (!kit.contractId) throw new Error("Could not create the account.");
    store.set(PASSKEY_KEY, kit.contractId);
    savedKit = async () => kit;
    acct = passkeyAccount(kit.contractId, async () => kit, fee, w);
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
  store.del(PASSKEY_KEY);
  savedKit = null;
}
