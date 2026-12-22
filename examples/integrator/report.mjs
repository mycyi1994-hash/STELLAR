// The price of a stock, or the reason there is none.   node report.mjs NVDA
import { Orbit7 } from "@orbit7/sdk";

const symbol = process.argv[2] ?? "NVDA";
const orbit7 = new Orbit7();
const answer = await orbit7.price(symbol);
if (answer.ok) console.log(`${symbol} $${answer.price.toFixed(2)}`);
else {
  const { opensAt } = await orbit7.market();
  console.log(`${symbol}: no price, ${answer.reason}${opensAt ? `, opens ${opensAt.toISOString()}` : ""}`);
}
