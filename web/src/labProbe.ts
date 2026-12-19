// An isolated, opt-in TESTNET write. No access to application accounts, vault or live feeds.
// Use the deployed PriceGuard bytecode with two temporary, immutable synthetic inputs.
import { Address, Asset, Keypair, Networks, Operation, TransactionBuilder, contract, hash, rpc } from "@stellar/stellar-sdk";
import type { Result, Settings } from "./labModel";

type Config = Settings & {
  network: string;
  rpcUrl: string;
  passphrase: string;
  contracts: { guard: string };
};
type Guard = {
  verdict(args: { assets: string[] }): Promise<contract.AssembledTransaction<{ reason: number; max_gap_bps: number }>>;
};
export type Receipt = { tx: string; reason: number; expected: number; gap: number; guard: string; primary: string; check: string };
type Limits = { max_gap_bps: number; max_age: number; check_max_age: number };

/** The probe's progress messages, in order. Funding and installing are one step for the reader. */
export const STAGES = ["Funding accounts", "Installing fixture code", "Creating feeds and guard", "Recording the verdict"] as const;
/** "Step n of 3" for a progress message; anything before the first message counts as step 1. */
export function stepOf(stage: string): 1 | 2 | 3 {
  const i = STAGES.indexOf(stage as (typeof STAGES)[number]);
  return i >= 3 ? 3 : i === 2 ? 2 : 1;
}

// The guard copy's config, built field by field: nothing of the live guard's sources, relayer pin or
// dollar oracle carries over. The two fixtures are the voting pair (primary, backup). The guard's
// third, NYSE-hours source is the native XLM token contract, which has no `quotes`, so it never
// votes and the result does not depend on the hour of the run. The backup gets the check age limit,
// which is what labModel applies to the second input.
export function isolatedConfig(guard: Limits, primary: string, check: string, passphrase: string) {
  return {
    clock: primary,
    primary,
    backup: check,
    check: Asset.native().contractId(passphrase),
    max_gap_bps: guard.max_gap_bps,
    max_age: guard.max_age,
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
  // Stellar admits one Soroban transaction per account per ledger. Three fresh accounts let the two
  // feeds and the guard copy be created in the same ledger: their constructors do not call each
  // other, and the addresses come from simulation.
  const [signer, ...helpers] = [0, 1, 2].map(() => Keypair.random());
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
  const feeds = await Promise.all([
    creation(helpers[0], fixtureHash, fixtureSpec.funcArgsToScVals("__constructor", { input: sample.scene })),
    creation(helpers[1], fixtureHash, fixtureSpec.funcArgsToScVals("__constructor", { input: sample.check })),
  ]);
  const [primary, check] = feeds.map((f) => f.id);
  const cfg = isolatedConfig(deployment.guard, primary, check, networkPassphrase);
  const created = [...feeds, await creation(signer, guardHash, guardSpec.funcArgsToScVals("__constructor", { cfg }))];
  const queued = await Promise.all(created.map(({ ready }) => server.sendTransaction(ready)));
  if (queued.some((r) => r.status === "ERROR")) throw new Error("Contract creation was refused. No verdict was recorded.");
  const done = await Promise.all(queued.map((r) => server.pollTransaction(r.hash, { attempts: 20 })));
  if (done.some((r) => r.status !== "SUCCESS")) throw new Error("Contract creation failed. No verdict was recorded.");
  const guard = new contract.Client(guardSpec, { ...options, contractId: created[2].id }) as contract.Client & Guard;
  progress(STAGES[3]);
  const prepared = await guard.verdict({ assets: deployment.config.components });
  const sent = await prepared.signAndSend({ force: true });
  const tx = sent.sendTransactionResponse?.hash;
  if (!tx || sent.getTransactionResponse?.status !== "SUCCESS") throw new Error("No confirmed testnet receipt.");
  return {
    tx, primary, check, guard: guard.options.contractId, reason: sent.result.reason,
    gap: sent.result.max_gap_bps, expected: sample.reason,
  };
}
