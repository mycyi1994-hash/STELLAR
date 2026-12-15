import { Asset, Networks, hash } from "@stellar/stellar-sdk";
import { reader, server, DEPLOY, C } from "../chain";
import registry from "../../../deployments/issuer-registry.json";
import { type Balance, type Trade, type Line, type Flags, validateBalances, checkIssuer, quote } from "./model";

export const { assets, maxLots } = registry;
export async function verifyWasm(id: string, wanted: string) {
  if (DEPLOY.network !== "testnet" || DEPLOY.passphrase !== Networks.TESTNET) throw Error("Stellar testnet only.");
  const digest = Array.from(hash(await server.getContractWasmByContractId(id)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
  if (digest !== wanted) throw Error("Unexpected contract code. Operation refused.");
}

async function horizon(id: string): Promise<{ flags: Flags; balances: Line[] }> {
  const r = await fetch("https://horizon-testnet.stellar.org/accounts/" + id, {
    signal: AbortSignal.timeout(45000),
    cache: "no-store",
  }).catch(() => {
    throw Error("No response from Horizon. No transaction sent. Check your connection and retry.");
  });
  if (!r.ok) throw Error("Cannot verify Stellar account permissions.");
  const a = await r.json();
  if (a.account_id !== id) throw Error("Unexpected Horizon account.");
  return a;
}

export async function inspect(
  id: string,
  owner?: string,
  trade?: { side: Trade; lots: string },
): Promise<Balance> {
  const [usdc, xlm] = assets;
  if (
    registry.network !== "testnet" ||
    assets.length !== 2 ||
    !usdc.issuer ||
    !usdc.admin ||
    usdc.token !== C.usd ||
    new Asset("USDC", usdc.issuer).contractId(Networks.TESTNET) !== usdc.token ||
    Asset.native().contractId(Networks.TESTNET) !== xlm.token
  )
    throw Error("Incorrect testnet asset configuration.");
  const [basket, u, x] = await Promise.all([
    reader(id),
    reader(usdc.token),
    reader(xlm.token),
    verifyWasm(id, registry.basketWasmHash),
  ]);
  const [rows, total, owned, available, admin, authorized, authorizedPool] = await Promise.all([
    basket.reserves(),
    basket.total_supply(),
    owner ? basket.balance({ id: owner }) : null,
    owner ? Promise.all([u.balance({ id: owner }), x.balance({ id: owner })]) : null,
    u.admin(),
    owner ? u.authorized({ id: owner }) : null,
    u.authorized({ id }),
  ]);
  if (admin.result !== usdc.admin || !authorizedPool.result || (owner && !authorized?.result))
    throw Error("USDC administrator or authorization check failed.");
  const b: Balance = {
    supply: total.result,
    rows: rows.result,
    owned: owned?.result ?? 0n,
    available: available?.map((a) => a.result) ?? [0n, 0n],
  };
  validateBalances(assets, b);
  if (trade && owner) {
    const q = quote(assets, b, trade.lots, maxLots, trade.side);
    const [issuer, user] = await Promise.all([
      horizon(usdc.issuer),
      owner.startsWith("G") ? horizon(owner) : null,
    ]);
    checkIssuer(usdc, issuer.flags, user ? user.balances : null, trade.side, q.lots);
  }
  return b;
}
