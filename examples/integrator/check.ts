// Compiled by the release check, never run: the package's types as an app uses them.
import { contract } from "@stellar/stellar-sdk";
import { Orbit7, type Price, type Reason } from "@orbit7/sdk";

export async function show(orbit7: Orbit7, symbol: string): Promise<string> {
  const p: Price = await orbit7.price(symbol);
  if (p.ok) return p.price.toFixed(2);
  const reason: Reason = p.reason;
  if (reason === "MarketClosed") return "Closed";
  // The strict guard rests outside regular hours: that is no fault.
  return reason === "StalePrice" && !(await orbit7.market()).regularHours ? "Opens 09:30 New York" : reason;
}

/** Borrow from a lender like examples/lender, with NVDA's newest signed prices in the same transaction. */
export async function borrow(orbit7: Orbit7, lender: contract.Client, user: string, shares: bigint, dollars: bigint) {
  type Lender = { borrow(args: object, options: { simulate: false }): Promise<contract.AssembledTransaction<unknown>> };
  const call = await (lender as unknown as Lender).borrow({ user, shares, dollars }, { simulate: false });
  return (await orbit7.withPrices(["NVDA"], call)).signAndSend();
}
