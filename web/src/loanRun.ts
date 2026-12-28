// A loan by an account made for this one run: it buys test AAPL from the test issuer's offer on the
// Stellar DEX (tools/blend.mjs --offer), posts it to Blend's strict pool and borrows test USDC, with
// Chainlink's newest signed prices in the same transaction, then pays the USDC back. Outside regular
// hours the strict guard has no price, so that pool refuses and nothing is sent for the loan. The
// account then asks the next pool: the same stock at the 24/5 guard's price and, when the stock market
// is shut altogether, its test XLM at the price of the guard over Stellar's own oracles. So a visitor
// sees a refusal and a loan at any hour. Nothing of the visitor's own is touched. The key is not kept:
// what was posted stays posted, with the few millionths of a dollar of interest that the repayment did
// not cover.
import { Asset, Keypair, Operation, TransactionBuilder, contract } from "@stellar/stellar-sdk";
import blend from "../../deployments/blend-testnet.json";
import { blendUsdc, hashOf, submitClassic, type Writers } from "./account";
import { BID } from "./fee";
import { C, DEPLOY, padAssembled, reader, server, type Verdict } from "./chain";
import { newerPrices, withPrices } from "./signed";
import { D7 } from "./units";

export const LOAN = {
  stock: blend.stock,
  /** Test AAPL bought and posted, and test USDC borrowed: at most a third of what Blend allows. */
  posted: 2n,
  borrowed: 100n,
};
const STOCK = { token: LOAN.stock.token, symbol: LOAN.stock.ticker, posted: LOAN.posted * D7 };
/** The pools the account asks, in this order, until one lends. */
export const POOLS = [
  { name: "strict pool", pool: blend.strict.pool, navfeed: blend.strict.navfeed, guard: C.strictGuard as string, ...STOCK, reports: true },
  { name: "24/5 pool", pool: blend.pool, navfeed: blend.navfeed, guard: C.guard as string, ...STOCK, reports: true },
  { name: "XLM pool", pool: blend.open.pool, navfeed: blend.open.navfeed, guard: blend.open.guard, token: Asset.native().contractId(DEPLOY.passphrase), symbol: "XLM", posted: 4000n * D7, reports: false },
];
type Pool = (typeof POOLS)[number];

/** How a pool answered: a loan, or a refusal before anything was sent, with its guard's code. */
export type Outcome = { kind: "lent"; hash: string } | { kind: "refused"; reason: number };
export type Progress = { account?: string; bought?: string; /** One for each pool asked so far. */ asked?: Outcome[]; repaid?: string };

/** What a pool's oracle says its collateral is worth now (8 decimals), or null: no loan. */
export async function loanPrice(p: Pool = POOLS[0]): Promise<bigint | null> {
  const feed = await reader(p.navfeed);
  return (await feed.lastprice({ asset: { tag: "Stellar", values: [p.token] } })).result?.price ?? null;
}

/** A new account with Friendbot's test XLM, once the RPC has seen it. */
async function funded(address: string) {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${address}`);
  if (!r.ok) throw new Error("Friendbot could not fund a test account. Try again.");
  for (let left = 6; ; left--) {
    try {
      return await server.getAccount(address);
    } catch (e) {
      if (!left) throw e;
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  }
}

export async function runLoan(on: (p: Progress) => void): Promise<void> {
  const kp = Keypair.random();
  const me = kp.publicKey();
  const { signTransaction } = contract.basicNodeSigner(kp, DEPLOY.passphrase);
  const account = await funded(me);
  on({ account: me });

  const stock = new Asset(LOAN.stock.code, LOAN.stock.issuer);
  const buy = new TransactionBuilder(account, { fee: BID, networkPassphrase: DEPLOY.passphrase })
    .addOperation(Operation.changeTrust({ asset: stock }))
    .addOperation(Operation.changeTrust({ asset: await blendUsdc() }))
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: String(Number(LOAN.posted) * LOAN.stock.offer.xlmEach),
        destination: me,
        destAsset: stock,
        destAmount: String(LOAN.posted),
        path: [],
      }),
    )
    .setTimeout(120)
    .build();
  const bought = await submitClassic(buy, signTransaction, "buy test AAPL from the test issuer's offer");
  on({ account: me, bought });

  const at = (contractId: string) =>
    contract.Client.from({ contractId, networkPassphrase: DEPLOY.passphrase, rpcUrl: DEPLOY.rpcUrl, server, publicKey: me, signTransaction, fee: BID } as contract.ClientOptions);
  const submit = (requests: { request_type: number; address: string; amount: bigint }[]) => ({ from: me, spender: me, to: me, requests });
  const owed = { address: blend.blend.USDC, amount: LOAN.borrowed * D7 };
  const asked: Outcome[] = [];
  const ask = async (p: Pool): Promise<Outcome> => {
    const args = submit([{ request_type: 2, address: p.token, amount: p.posted }, { request_type: 4, ...owed }]);
    try {
      const [pool, prices] = await Promise.all([at(p.pool), p.reports ? newerPrices() : []]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tx = padAssembled(p.reports ? await withPrices({ at } as Writers, me, prices, pool, p.pool, "submit", args) : await (pool as any).submit(args));
      return { kind: "lent", hash: hashOf(await tx.signAndSend()) };
    } catch (e) {
      // Blend asked its oracle, got no price and stopped: say what the guard says. A simulation that
      // failed while there is a price, or a read that never reached the contract, is an error.
      const stopped = /Error\((WasmVm|Contract)/.test(String((e as Error)?.message ?? e));
      if (!stopped || (await loanPrice(p)) !== null) throw e;
      const v: Verdict = (await (await reader(p.guard)).verdict({ assets: [p.symbol] })).result;
      return { kind: "refused", reason: v.reason };
    }
  };
  for (const p of POOLS) {
    const outcome = await ask(p);
    asked.push(outcome);
    on({ account: me, bought, asked: [...asked] });
    if (outcome.kind === "refused") continue;
    // Paid back at once, so that the pool's test USDC is there for the next run.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const back = await ((await at(p.pool)) as any).submit(submit([{ request_type: 5, ...owed }]));
    on({ account: me, bought, asked, repaid: hashOf(await padAssembled(back).signAndSend()) });
    return;
  }
}
