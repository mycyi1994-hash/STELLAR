// An isolated, opt-in TESTNET write. No access to application accounts, vault or live feeds.
// Use the deployed PriceGuard bytecode with two temporary, immutable synthetic inputs.
import { Keypair, Networks, Operation, TransactionBuilder, contract, hash, rpc } from "@stellar/stellar-sdk";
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

export async function probe(
  deployment: Config, sample: Result, fixture: Uint8Array, progress: (message: string) => void,
): Promise<Receipt> {
  const { rpcUrl, passphrase: networkPassphrase } = deployment;
  if (deployment.network !== "testnet" || networkPassphrase !== Networks.TESTNET)
    throw new Error("Lab fixtures run on Stellar testnet only.");
  if (fixture[0] !== 0 || fixture[1] !== 97 || fixture[2] !== 115 || fixture[3] !== 109)
    throw new Error("Build lab-fixture.wasm first. See docs/lab.md.");
  const server = new rpc.Server(rpcUrl, { timeout: 20000 });
  const signer = Keypair.random();
  const publicKey = signer.publicKey();
  const options = {
    rpcUrl, server, networkPassphrase, publicKey,
    signTransaction: contract.basicNodeSigner(signer, networkPassphrase).signTransaction,
  };
  progress("Reading PriceGuard code");
  const guardHash = hash(await server.getContractWasmByContractId(deployment.contracts.guard));
  const fixtureHash = hash(fixture);
  progress("Funding a fresh test account");
  const funded = await fetch("https://friendbot.stellar.org/?addr=" + publicKey, { signal: AbortSignal.timeout(30000) });
  if (!funded.ok) throw new Error("Friendbot is unavailable. Try again later.");
  progress("Checking the fixture code");
  // Usually a previous visitor installed it already. A reset removes the cached code.
  const installed = await server.getContractWasmByHash(fixtureHash).catch(() => null);
  if (!installed) {
    const envelope = new TransactionBuilder(await server.getAccount(publicKey), { fee: "10000", networkPassphrase })
      .addOperation(Operation.uploadContractWasm({ wasm: fixture })).setTimeout(80).build();
    const prepared = await server.prepareTransaction(envelope);
    prepared.sign(signer);
    const sent = await server.sendTransaction(prepared);
    if (sent.status === "ERROR" || (await server.pollTransaction(sent.hash, { attempts: 20 })).status !== "SUCCESS")
      throw new Error("Fixture upload failed. No verdict was recorded.");
  }
  async function deploy<T = unknown>(wasmHash: Uint8Array, params: Record<string, unknown>) {
    const prepared = await contract.Client.deploy<contract.Client & T>(params, { ...options, wasmHash });
    const sent = await prepared.signAndSend();
    return sent.result;
  }
  progress("Creating the clock and primary feed");
  const primary = (await deploy(fixtureHash, { input: sample.scene })).options.contractId;
  progress("Creating the check feed");
  const check = (await deploy(fixtureHash, { input: sample.check })).options.contractId;
  progress("Creating an isolated PriceGuard");
  const guard = await deploy<Guard>(guardHash, { cfg: { ...deployment.guard, clock: primary, primary, check } });
  progress("Recording the verdict on testnet");
  const prepared = await guard.verdict({ assets: deployment.config.components });
  const sent = await prepared.signAndSend({ force: true });
  const tx = sent.sendTransactionResponse?.hash;
  if (!tx || sent.getTransactionResponse?.status !== "SUCCESS") throw new Error("No confirmed testnet receipt.");
  return {
    tx, primary, check, guard: guard.options.contractId, reason: sent.result.reason,
    gap: sent.result.max_gap_bps, expected: sample.reason,
  };
}
