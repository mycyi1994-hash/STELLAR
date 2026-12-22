// The price of a stock, or the reason there is none.   node report.mjs NVDA
import { Orbit7 } from "@orbit7/sdk";

const symbol = process.argv[2] ?? "NVDA";
const orbit7 = new Orbit7(); // the strict guard: regular New York hours only
const answer = await orbit7.price(symbol);
if (answer.ok) console.log(`${symbol} $${answer.price.toFixed(2)}`);
else {
  const { opensAt, regularHours } = await orbit7.market();
  const why = opensAt ? `, opens ${opensAt.toISOString()}` : regularHours ? "" : ", outside regular hours (09:30 to 16:00 New York)";
  console.log(`${symbol}: no price, ${answer.reason}${why}`);
}
