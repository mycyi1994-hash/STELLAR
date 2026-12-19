import { nativeToScVal, rpc, scValToNative, StrKey } from "@stellar/stellar-sdk";
import { Orbit7 } from "../../sdk/src";
import record from "../../deployments/factory-testnet.json";
import { C, DEPLOY } from "./chain";
import { identity, type Launch, within } from "./directory";

export const factoryId = record.factory;
const sdk = new Orbit7({ rpcUrl: DEPLOY.rpcUrl, factory: record });
const server = new rpc.Server(DEPLOY.rpcUrl, { timeout: 12_000 });

/** Studio's factory record still names the previous price guard. The factory is replaced when the
 *  market next opens; until then no vault it made can be verified, so the UI says so without asking. */
export const factoryBehind = record.guard !== C.guard;

function assertDeployment() {
  if (
    DEPLOY.network !== "testnet" ||
    record.network !== "testnet" ||
    record.usd !== C.usd ||
    factoryBehind
  )
    throw Error("Studio's factory still reads the previous price guard. It is replaced when the market next opens. No signature requested.");
}

export async function checkTemplate() {
  assertDeployment();
  return within(sdk.factory.verifyTemplate());
}

export async function checkEntry(creator: string, symbol: string, expected?: string) {
  assertDeployment();
  return within(sdk.factory.verify(creator, symbol, expected));
}

// Only browse recent creation events. Their contents are discovery hints.
// No transaction client is exposed before the registry and binary checks pass.
export async function launches() {
  const health = await server.getHealth();
  const latest = health.latestLedger;
  const start = Math.max(health.oldestLedger + 1, latest - 9999);
  const created = nativeToScVal("created", { type: "symbol" }).toXDR("base64");
  const filters = [{ type: "contract" as const, contractIds: [factoryId], topics: [[created, "*", "*"]] }];
  const limit = 200;
  const r = await server.getEvents({ filters, startLedger: start, endLedger: latest + 1, limit });
  const found: Launch[] = [];
  for (const e of r.events) {
    try {
      if (e.contractId?.contractId() !== factoryId || e.ledger < start || e.ledger > latest) continue;
      const [name, creator, vault] = e.topic.map((t) => scValToNative(t));
      const [symbol, seed] = scValToNative(e.value);
      if (
        !/^[0-9a-f]{64}$/.test(e.txHash) ||
        !Number.isFinite(Date.parse(e.ledgerClosedAt)) ||
        name !== "created" ||
        !StrKey.isValidContract(vault) ||
        typeof seed !== "bigint" ||
        seed <= 0n
      )
        continue;
      found.push({
        ...identity(creator, symbol),
        vault,
        seed,
        tx: e.txHash,
        ledger: e.ledger,
        at: e.ledgerClosedAt,
      });
    } catch {
      /* Ignore malformed events. Registry lookup remains available. */
    }
  }
  return {
    entries: found.sort((a, b) => b.ledger - a.ledger),
    partial: r.events.length === limit,
    ledgers: latest - start + 1,
  };
}
