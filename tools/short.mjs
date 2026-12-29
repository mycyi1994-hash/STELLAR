// Which stocks have too few sources, and why: the reason behind the guard's #5 while the market is open.
// The guard takes a price only if two of its three sources have a current one. Outside regular hours
// that is Coinbase's and Binance's, and Binance's counts only while the stock trades $250 there in the
// hour (contracts/witness). One quiet stock then stops whoever asks for all seven, and nobody else.
import { client } from "./stellar.mjs";

const NAMES = ["Coinbase", "Binance", "Arbitrum"];
const voters = (pick) => NAMES.filter((_, s) => Number(pick.fresh) & (1 << s));

/** The stocks among `symbols` that fewer than two sources can vote on, from `verdict_and_sources`. */
export const shortOf = (symbols, picks) => symbols.filter((_, i) => picks[i] && voters(picks[i]).length < 2);

/** One line for a stock with too few sources. `traded`: the dollars Binance traded of it in the last
 *  hour and the floor it takes, if they were read. */
export function shortText(symbol, pick, traded) {
  const on = voters(pick);
  const who = on.length ? `only ${on[0]} has a current price` : "no source has a current price";
  const quiet = traded && traded.usd < traded.floor && !on.includes("Binance");
  return `${symbol}: ${who}${quiet ? `. Binance traded $${Math.floor(traded.usd)} of it in the last hour, under the $${traded.floor} it takes to count` : ""}`;
}

/** The lines for every stock that has too few, with Binance's volumes read from the witness contract. */
export async function whyShort(d, symbols, picks) {
  const short = shortOf(symbols, picks);
  if (!short.length) return [];
  const witness = await client(d, d.contracts.witness);
  const floor = Number((await witness.floor()).result) / 1e8;
  return Promise.all(short.map(async (symbol) => {
    const v = (await witness.volume({ asset: symbol })).result;
    return shortText(symbol, picks[symbols.indexOf(symbol)], v ? { usd: Number(v.usd) / 1e8, floor } : undefined);
  }));
}
