// A loan on the strict pool by an account made for this one run: it buys test AAPL from the test
// issuer's offer on the Stellar DEX (tools/blend.mjs --offer), posts it to Blend and borrows test
// USDC, with Chainlink's newest signed prices in the same transaction, then pays the USDC back.
// Outside regular hours the strict guard has no price, Blend refuses, and nothing is sent for the
// loan. Nothing of the visitor's own is touched. The key is not kept: the test AAPL stays posted,
// with the few millionths of a dollar of interest that the repayment did not cover.
import { Asset, Keypair, Operation, TransactionBuilder, contract } from "@stellar/stellar-sdk";
import blend from "../../deployments/blend-testnet.json";
import { blendUsdc, hashOf, submitClassic, type Writers } from "./account";
import { BID } from "./fee";
import { C, DEPLOY, padAssembled, reader, server, type Verdict } from "./chain";
import { newerPrices, withPrices } from "./signed";
import { D7 } from "./units";

export const LOAN = {
  pool: blend.strict.pool,
  navfeed: blend.strict.navfeed,
  stock: blend.stock,
  /** Test AAPL posted, and test USDC borrowed against it: under a third of what Blend allows. */
  posted: 2n,
  borrowed: 100n,
};

/** How the loan ended: sent, or refused before anything was sent, with the strict guard's code. */
export type Outcome = { kind: "lent"; hash: string } | { kind: "refused"; reason: number };
export type Progress = { account?: string; bought?: string; outcome?: Outcome; repaid?: string };

/** What the strict pool's oracle says the test stock is worth now (8 decimals), or null: no loan. */
export async function loanPrice(): Promise<bigint | null> {
  const feed = await reader(LOAN.navfeed);
  return (await feed.lastprice({ asset: { tag: "Stellar", values: [LOAN.stock.token] } })).result?.price ?? null;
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
  const args = {
    from: me,
    spender: me,
    to: me,
    requests: [
      { request_type: 2, address: LOAN.stock.token, amount: LOAN.posted * D7 },
      { request_type: 4, address: blend.blend.USDC, amount: LOAN.borrowed * D7 },
    ],
  };
  const [pool, prices] = await Promise.all([at(LOAN.pool), newerPrices()]);
  let tx;
  try {
    tx = padAssembled(await withPrices({ at } as Writers, me, prices, pool, LOAN.pool, "submit", args));
  } catch (e) {
    // Blend asked its oracle, got no price and stopped: say what the guard says. A simulation that
    // failed while there is a price, or a read that never reached the contract, is an error.
    const stopped = /Error\((WasmVm|Contract)/.test(String((e as Error)?.message ?? e));
    if (!stopped || (await loanPrice()) !== null) throw e;
    const v: Verdict = (await (await reader(C.strictGuard)).verdict({ assets: [LOAN.stock.ticker] })).result;
    on({ account: me, bought, outcome: { kind: "refused", reason: v.reason } });
    return;
  }
  const outcome: Outcome = { kind: "lent", hash: hashOf(await tx.signAndSend()) };
  on({ account: me, bought, outcome });
  // Paid back at once, so that the pool's test USDC is there for the next run.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const back = await (pool as any).submit({ ...args, requests: [{ request_type: 5, address: blend.blend.USDC, amount: LOAN.borrowed * D7 }] });
  on({ account: me, bought, outcome, repaid: hashOf(await padAssembled(back).signAndSend()) });
}
