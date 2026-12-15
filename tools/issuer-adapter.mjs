// Testnet-only policy layer for an unchanged fixed-lot backing contract.
// Source-controlled registry entries are operator approvals, never user requests.
import { createHash } from "node:crypto";
import { Asset, Networks, StrKey, contract, rpc } from "@stellar/stellar-sdk";
import defaults from "../deployments/issuer-registry.json" with { type: "json" };
import { pad } from "./stellar.mjs";

const base = "https://horizon-testnet.stellar.org";
export const rpcUrl = "https://soroban-testnet.stellar.org";
export const passphrase = Networks.TESTNET;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sha = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const account = (address) => typeof address === "string" && StrKey.isValidEd25519PublicKey(address);
const contractId = (address) => typeof address === "string" && StrKey.isValidContract(address);
const MAX_ATOMIC = (1n << 127n) - 1n;
const MAX_CLASSIC = (1n << 63n) - 1n;

function requireThat(ok, message) {
  if (!ok) throw new Error(message);
}

export function validateRegistry(registry = defaults) {
  requireThat(registry?.network === "testnet" && sha(registry.basketWasmHash), "Expected testnet basket hash");
  const { assets, maxLots } = registry;
  requireThat(Number.isSafeInteger(maxLots) && maxLots >= 1 && maxLots <= 1000000, "Invalid lot cap");
  requireThat(Array.isArray(assets) && assets.length >= 2 && assets.length <= 7, "Expected 2 to 7 assets");
  const tokens = new Set();
  let synthetic = 0;
  for (const a of assets) {
    requireThat(a && ["classic", "native", "sep41"].includes(a.kind), "Unknown asset type");
    requireThat(["active", "exit-only", "blocked"].includes(a.status), "Missing issuer status");
    requireThat(contractId(a.token) && !tokens.has(a.token), "Invalid or repeated token");
    tokens.add(a.token);
    requireThat(typeof a.code === "string" && /^[a-zA-Z0-9]{1,12}$/.test(a.code), "Invalid asset code");
    requireThat(typeof a.synthetic === "boolean", "Explicit synthetic disclosure required");
    synthetic += Number(a.synthetic);
    requireThat(
      typeof a.units === "string" &&
        /^[1-9][0-9]{0,38}$/.test(a.units) &&
        BigInt(a.units) * BigInt(maxLots) <= (a.kind === "sep41" ? MAX_ATOMIC : MAX_CLASSIC),
      "Invalid base units",
    );
    if (a.kind === "sep41") {
      requireThat(
        sha(a.wasmHash) && (account(a.admin) || contractId(a.admin)) && a.issuer === a.admin,
        "Custom SEP-41 requires an approved implementation and named admin",
      );
      requireThat(Number.isInteger(a.decimals) && a.decimals >= 0 && a.decimals <= 18, "Invalid decimals");
      requireThat(
        a.authorization === "authorized" || a.authorization === "simulate",
        "Define custom transfer checks",
      );
    } else {
      requireThat(a.decimals === 7 && !a.synthetic, "Unexpected Stellar asset metadata");
      if (a.kind === "classic") {
        requireThat(
          account(a.issuer) && (account(a.admin) || contractId(a.admin)),
          "Issuer and asset admin required",
        );
        requireThat(
          a.code !== "XLM" && new Asset(a.code, a.issuer).contractId(passphrase) === a.token,
          "Token ID does not match the approved issuer and code",
        );
      } else {
        requireThat(
          a.code === "XLM" && a.issuer === null && a.token === Asset.native().contractId(passphrase),
          "Native XLM must use the testnet native asset contract",
        );
      }
    }
  }
  requireThat(synthetic <= 1, "Only one synthetic component is supported");
  return registry;
}

export function legs(registry = defaults) {
  return validateRegistry(registry).assets.map(({ token, units, synthetic }) => ({
    token,
    units: BigInt(units),
    synthetic,
  }));
}

export function approveRequest(registry, action, holder, lots) {
  validateRegistry(registry);
  requireThat(action === "issue" || action === "redeem", "Only issue or redeem allowed");
  requireThat(account(holder), "A Stellar testnet G account is required");
  requireThat(typeof lots === "bigint" && lots > 0n && lots <= BigInt(registry.maxLots), "Invalid lots");
  for (const a of registry.assets) {
    requireThat(
      a.status === "active" || (action === "redeem" && a.status === "exit-only"),
      a.code + " is " + a.status,
    );
    requireThat(a.issuer !== holder, "The issuer cannot act as the depositor");
  }
}

function amount(value) {
  requireThat(typeof value === "string" && /^\d{1,12}\.\d{7}$/.test(value), "Missing or invalid trustline amount");
  return BigInt(value.replace(".", ""));
}

export function checkClassic(a, issuer, balances, action, lots) {
  const f = issuer?.flags;
  requireThat(
    issuer?.account_id === a.issuer &&
      ["auth_required", "auth_revocable", "auth_clawback_enabled"].every((k) => typeof f?.[k] === "boolean"),
    "Cannot verify the issuer account",
  );
  const line = balances.find((b) => b.asset_code === a.code && b.asset_issuer === a.issuer);
  requireThat(line && line.is_authorized === true, a.code + " holder trustline missing or unauthorized");
  const clawback = f.auth_clawback_enabled || line.is_clawback_enabled === true;
  if (action === "issue") {
    requireThat(!clawback, "No new deposits of clawback-enabled assets");
    requireThat(
      !f.auth_revocable || a.allowRevocation === true,
      "Explicit approval required for the revocation risk",
    );
  }
  const needed = BigInt(a.units) * lots;
  const room =
    action === "issue"
      ? amount(line.balance) - amount(line.selling_liabilities)
      : amount(line.limit) - amount(line.balance) - amount(line.buying_liabilities);
  requireThat(room >= needed, a.code + " trustline has insufficient spendable balance or receiving capacity");
  return {
    code: a.code,
    issuerActive: true,
    authorized: true,
    authRequired: f.auth_required,
    authRevocable: f.auth_revocable,
    clawback,
  };
}

async function getAccount(id) {
  const r = await fetch(base + "/accounts/" + id, { signal: AbortSignal.timeout(20000) });
  requireThat(r.ok, "Issuer or holder account unavailable on testnet");
  const data = await r.json();
  requireThat(data.account_id === id, "Account mismatch");
  return data;
}

function matches(expected, actual) {
  return (
    Array.isArray(actual) &&
    expected.length === actual.length &&
    expected.every(
      ({ token, units, synthetic }, i) =>
        actual[i].token === token && actual[i].units === units && actual[i].synthetic === synthetic,
    )
  );
}

export function inspectReserves(registry, rows, supply) {
  requireThat(typeof supply === "bigint" && supply >= 0n, "Invalid supply");
  const expected = legs(registry);
  requireThat(
    matches(
      expected,
      rows.map((r) => r.leg),
    ),
    "Unexpected reserve recipe",
  );
  for (const [i, row] of rows.entries()) {
    requireThat(
      row.required === expected[i].units * supply && typeof row.held === "bigint" && row.held >= row.required,
      "Reserve shortfall or inconsistent readings. Retry after checking the basket.",
    );
  }
}

// Construct one adapter per selected basket. A subsequent use checks status, code hashes,
// trustlines, on-chain authorization and exact reserves again before simulating the call.
export function issuerAdapter({ basketId, registry = defaults }) {
  requireThat(contractId(basketId), "Invalid basket ID");
  registry = structuredClone(validateRegistry(registry));
  const server = new rpc.Server(rpcUrl, { timeout: 30000 });
  const options = { rpcUrl, networkPassphrase: passphrase, server };
  const tokenClient = (id) => contract.Client.from({ ...options, contractId: id });
  const codeHash = async (id) => digest(await server.getContractWasmByContractId(id));
  const recipe = legs(registry);
  async function inspect({ action, holder, lots }) {
    approveRequest(registry, action, holder, lots);
    const [code, basket, user] = await Promise.all([codeHash(basketId), tokenClient(basketId), getAccount(holder)]);
    requireThat(code === registry.basketWasmHash, "Unapproved basket implementation");
    const [actual, supply, owned, reserves] = await Promise.all([
      basket.legs(),
      basket.total_supply(),
      basket.balance({ id: holder }),
      basket.reserves(),
    ]);
    requireThat(matches(recipe, actual.result), "Unexpected basket asset, order or amount");
    inspectReserves(registry, reserves.result, supply.result);
    if (action === "redeem") requireThat(owned.result >= lots, "Insufficient receipts");
    const policy = await Promise.all(
      registry.assets.map(async (a) => {
        const token = await tokenClient(a.token);
        const [symbol, decimals, available] = await Promise.all([
          token.symbol(),
          token.decimals(),
          token.balance({ id: holder }),
        ]);
        requireThat(
          symbol.result === (a.kind === "native" ? "native" : a.code) && decimals.result === a.decimals,
          "Unexpected token metadata",
        );
        if (action === "issue") requireThat(available.result >= BigInt(a.units) * lots, "Insufficient " + a.code);
        let p = {
          code: a.code,
          issuerActive: true,
          authorized: true,
          authRequired: false,
          authRevocable: false,
          clawback: false,
        };
        if (a.kind === "native") return p;
        requireThat((await token.admin()).result === a.admin, "Token administrator changed");
        if (a.kind === "classic") {
          p = checkClassic(a, await getAccount(a.issuer), user.balances, action, lots);
        } else {
          requireThat((await codeHash(a.token)) === a.wasmHash, "Custom SEP-41 implementation changed");
          // A third-party SEP-41 contract need not expose Stellar authorization flags.
          p = { ...p, authRequired: null, authRevocable: null, clawback: null, authorized: null };
        }
        if (a.kind === "classic" || a.authorization === "authorized") {
          const ok = await Promise.all([holder, basketId].map((id) => token.authorized({ id })));
          requireThat(
            ok.every((x) => x.result === true),
            "Holder or basket is frozen",
          );
          p.authorized = true;
        }
        return p;
      }),
    );
    return { action, holder, lots, policy, supply: supply.result, owned: owned.result, reserves: reserves.result };
  }
  async function prepare({ action, holder, lots, signTransaction }) {
    const checked = await inspect({ action, holder, lots });
    const basket = await contract.Client.from({
      ...options,
      contractId: basketId,
      publicKey: holder,
      signTransaction,
    });
    const tx = await basket[action]({ holder, lots }, { timeoutInSeconds: 90 });
    // Simulation is the final transfer check, including custom restrictions, any
    // native minimum balance, and exact token balance deltas in the basket.
    return { checked, tx: pad(tx) };
  }
  return { inspect, prepare };
}
