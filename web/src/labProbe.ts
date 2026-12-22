// An isolated, opt-in TESTNET write. No access to application accounts, vault or live feeds.
// Use the deployed PriceGuard bytecode with two or three temporary, immutable synthetic inputs.
import { Address, Asset, Keypair, Networks, Operation, TransactionBuilder, contract, hash, rpc } from "@stellar/stellar-sdk";
// A value import, so the extension is explicit for Node (tools/lab.mjs) as well as Vite.
import { isRegular, type Result, type Settings } from "./labModel.ts";

type Config = Settings & {
  network: string;
  rpcUrl: string;
  passphrase: string;
  contracts: { guard: string };
};
type Guard = {
  verdict(args: { assets: string[] }): Promise<contract.AssembledTransaction<{ reason: number; max_gap_bps: number; prices: bigint[] }>>;
  checked_prices(args: { assets: string[] }): Promise<contract.AssembledTransaction<bigint[]>>;
};
export type Receipt = {
  tx: string; reason: number; expected: number; gap: number; guard: string; primary: string; check: string;
  /** Three-source scene only: the third fixture, whether the verdict's ledger was in regular NYSE
   *  hours (the check votes only then), NVDA's price in cents (null when refused), the predicted
   *  price, and the `checked_prices` transaction that returned it. */
  third?: string; regular?: boolean; price?: number | null; expectedPrice?: number | null; pricesTx?: string;
};
/** Whether the chain gave the predicted reason and, in the three-source scene, the predicted price. */
export const matches = (r: Receipt) => r.reason === r.expected && (r.expectedPrice === undefined || r.price === r.expectedPrice);
type Limits = { max_gap_bps: number; max_age: number; check_max_age: number };

/** The probe's progress messages, in order. Funding and installing are one step for the reader. */
export const STAGES = ["Funding accounts", "Installing fixture code", "Creating feeds and guard", "Recording the verdict", "Recording the price"] as const;
/** "Step n of 3" for a progress message; anything before the first message counts as step 1. */
export function stepOf(stage: string): 1 | 2 | 3 {
  const i = STAGES.indexOf(stage as (typeof STAGES)[number]);
  return i >= 3 ? 3 : i === 2 ? 2 : 1;
}

// The guard copy's config, built field by field: nothing of the live guard's sources, relayer pin or
// dollar oracle carries over. The fixtures are the voting pair (primary, backup). The guard's
// third, NYSE-hours source is a third fixture in the three-source scene; otherwise it is the native
// XLM token contract, which has no `quotes`, so it never votes and the result does not depend on the
// hour of the run. The primary and the backup get the check age limit, which is what labModel applies
// to both inputs. `Unpinned` and `Unchecked` encode the same in the live guard and in this repo's newer one.
export function isolatedConfig(guard: Limits, primary: string, check: string, passphrase: string, third?: string) {
  return {
    clock: primary,
    primary,
    backup: check,
    check: third ?? Asset.native().contractId(passphrase),
    max_gap_bps: guard.max_gap_bps,
    max_age: guard.max_age,
    primary_max_age: guard.check_max_age,
    backup_max_age: guard.check_max_age,
    check_max_age: guard.check_max_age,
    pins: { tag: "Unpinned", values: undefined },
    dollar: { tag: "Unchecked", values: undefined },
  };
}

export async function probe(
  deployment: Config, sample: Result, fixture: Uint8Array, progress: (message: string) => void,
): Promise<Receipt> {
  const { rpcUrl, passphrase: networkPassphrase } = deployment;
  if (deployment.network !== "testnet" || networkPassphrase !== Networks.TESTNET)
    throw new Error("Lab fixtures run on Stellar testnet only.");
  if (fixture[0] !== 0 || fixture[1] !== 97 || fixture[2] !== 115 || fixture[3] !== 109)
    throw new Error("Build lab-fixture.wasm first. See docs/lab.md.");
  const server = new rpc.Server(rpcUrl, { timeout: 20000 });
  // Stellar admits one Soroban transaction per account per ledger. One fresh account per feed plus
  // one for the guard copy lets them all be created in the same ledger: their constructors do not
  // call each other, and the addresses come from simulation.
  const inputs = sample.third ? [sample.scene, sample.check, sample.third] : [sample.scene, sample.check];
  const [signer, ...helpers] = [0, ...inputs].map(() => Keypair.random());
  const publicKey = signer.publicKey();
  const options = {
    rpcUrl, server, networkPassphrase, publicKey,
    signTransaction: contract.basicNodeSigner(signer, networkPassphrase).signTransaction,
  };
  progress(STAGES[0]);
  const fixtureHash = hash(fixture);
  const fund = (kp: Keypair) =>
    fetch("https://friendbot.stellar.org/?addr=" + kp.publicKey(), { signal: AbortSignal.timeout(30000) });
  // Read the guard first, so no test XLM is requested while testnet RPC is down. The fixture lookup
  // runs alongside Friendbot: usually a previous visitor installed it; a testnet reset removes it.
  const guardCode = await server.getContractWasmByContractId(deployment.contracts.guard);
  const [installed, ...funded] = await Promise.all([
    server.getContractWasmByHash(fixtureHash).catch(() => null),
    ...[signer, ...helpers].map(fund),
  ]);
  const guardHash = hash(guardCode);
  if (funded.some((r) => !r.ok)) throw new Error("Friendbot is unavailable. Try again later.");
  if (!installed) {
    progress(STAGES[1]);
    const envelope = new TransactionBuilder(await server.getAccount(publicKey), { fee: "10000", networkPassphrase })
      .addOperation(Operation.uploadContractWasm({ wasm: fixture })).setTimeout(80).build();
    const prepared = await server.prepareTransaction(envelope);
    prepared.sign(signer);
    const sent = await server.sendTransaction(prepared);
    if (sent.status === "ERROR" || (await server.pollTransaction(sent.hash, { attempts: 20 })).status !== "SUCCESS")
      throw new Error("Fixture upload failed. No verdict was recorded.");
  }
  const fixtureSpec = contract.Spec.fromWasm(fixture);
  const guardSpec = contract.Spec.fromWasm(guardCode);
  async function creation(kp: Keypair, wasmHash: Uint8Array, constructorArgs: ReturnType<contract.Spec["funcArgsToScVals"]>) {
    const tx = new TransactionBuilder(await server.getAccount(kp.publicKey()), { fee: "10000", networkPassphrase })
      .addOperation(Operation.createCustomContract({ address: new Address(kp.publicKey()), wasmHash: Buffer.from(wasmHash), constructorArgs }))
      .setTimeout(80).build();
    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error("Contract creation would fail. No verdict was recorded.");
    const ready = rpc.assembleTransaction(tx, sim).build();
    ready.sign(kp);
    return { ready, id: Address.fromScVal(sim.result.retval).toString() };
  }
  progress(STAGES[2]);
  const feeds = await Promise.all(inputs.map((input, i) =>
    creation(helpers[i], fixtureHash, fixtureSpec.funcArgsToScVals("__constructor", { input }))));
  const [primary, check, third] = feeds.map((f) => f.id);
  const cfg = isolatedConfig(deployment.guard, primary, check, networkPassphrase, third);
  const created = [...feeds, await creation(signer, guardHash, guardSpec.funcArgsToScVals("__constructor", { cfg }))];
  const queued = await Promise.all(created.map(({ ready }) => server.sendTransaction(ready)));
  if (queued.some((r) => r.status === "ERROR")) throw new Error("Contract creation was refused. No verdict was recorded.");
  const done = await Promise.all(queued.map((r) => server.pollTransaction(r.hash, { attempts: 20 })));
  if (done.some((r) => r.status !== "SUCCESS")) throw new Error("Contract creation failed. No verdict was recorded.");
  const guard = new contract.Client(guardSpec, { ...options, contractId: created[created.length - 1].id }) as contract.Client & Guard;
  progress(STAGES[3]);
  const assets = deployment.config.components;
  const prepared = await guard.verdict({ assets });
  const sent = await prepared.signAndSend({ force: true });
  const tx = sent.sendTransactionResponse?.hash;
  const landed = sent.getTransactionResponse;
  if (!tx || landed?.status !== "SUCCESS") throw new Error("No confirmed testnet receipt.");
  const receipt: Receipt = {
    tx, primary, check, guard: guard.options.contractId, reason: sent.result.reason,
    gap: sent.result.max_gap_bps, expected: sample.reason,
  };
  if (!third) return receipt;
  // The check source votes only while the LEDGER is in regular NYSE hours, whatever instant the
  // fixtures replay, so the prediction follows the verdict's ledger close time.
  const regular = isRegular(Number(landed.createdAt));
  const want = regular || !sample.offHours ? { reason: sample.reason, price: sample.price ?? null } : sample.offHours;
  const nvda = assets.indexOf("NVDA");
  const cents = (p: bigint) => Number(p) / 1_000_000;
  Object.assign(receipt, {
    third, regular, expected: want.reason, expectedPrice: want.price,
    price: receipt.reason ? null : cents(sent.result.prices[nvda]),
  });
  if (receipt.reason) return receipt;
  // `checked_prices` returns only agreed prices and refuses with the reason otherwise: its receipt is the
  // price itself. The verdict above already records it, so a failure here keeps that receipt.
  progress(STAGES[4]);
  try {
    const priced = await (await guard.checked_prices({ assets })).signAndSend({ force: true });
    if (priced.sendTransactionResponse?.hash && priced.getTransactionResponse?.status === "SUCCESS") {
      receipt.pricesTx = priced.sendTransactionResponse.hash;
      receipt.price = cents(priced.result[nvda]);
    }
  } catch { /* the verdict receipt stands */ }
  return receipt;
}
