// What testnet asks for new storage right now, read from the ledger's own settings. No key; nothing is sent.
//
//   npm run rent
//
// The network prices new storage by how full its Soroban state is. Past the target the price has
// no ceiling, while a transaction's fee field ends at 429.4967295 XLM: a transaction that stores
// enough new data then cannot be paid for at all, by anyone. Reading prices, and writing over what
// is already stored (the relayers' posts), costs what it always did.
import { xdr } from "@stellar/stellar-sdk";
import { MAX_FEE, rentFor, rentPerKb } from "./fee.mjs";
import { deployment, serverFor } from "./stellar.mjs";

const d = deployment();
const id = (name) => (typeof xdr.ConfigSettingId[name] === "function" ? xdr.ConfigSettingId[name]() : xdr.ConfigSettingId[name]);
const key = (name) => xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: id(name) }));
const got = await serverFor(d.rpcUrl).getLedgerEntries(
  key("configSettingContractLedgerCostV0"),
  key("configSettingStateArchival"),
  key("configSettingLiveSorobanStateSizeWindow"),
);
const settings = Object.assign({}, ...got.entries.map((e) => JSON.parse(JSON.stringify(e.val)).config_setting));
const cost = settings.contract_ledger_cost_v0;
const keep = settings.state_archival;
const sizes = settings.live_soroban_state_size_window.map(BigInt);

const size = sizes.reduce((a, b) => a + b, 0n) / BigInt(sizes.length);
const target = BigInt(cost.soroban_state_target_size_bytes);
const high = BigInt(cost.rent_fee1_kb_soroban_state_size_high);
const perKb = rentPerKb({ size, target, low: BigInt(cost.rent_fee1_kb_soroban_state_size_low), high, growth: BigInt(cost.soroban_state_rent_fee_growth_factor) });
const week = BigInt(keep.min_persistent_ttl);
const kbWeek = rentFor(1024n, week, perKb, BigInt(keep.persistent_rent_rate_denominator));

const gb = (n) => (Number(n) / 1e9).toFixed(3);
const xlm = (n) => (Number(n) / 1e7).toFixed(Number(n) < 1e8 ? 3 : 1);
const perHour = (Number(sizes.at(-1) - sizes[0]) / 1e6 / (sizes.length - 1) / Number(keep.live_soroban_state_size_window_sample_period)) * 720;

console.log(`${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC, ledger ${got.latestLedger}, ${d.rpcUrl}`);
console.log(`Soroban state: ${gb(size)} GB (the last ${sizes.length} samples), target ${gb(target)} GB, ${perHour >= 0 ? "growing" : "shrinking"} ${Math.abs(perHour).toFixed(1)} MB an hour`);
console.log(`Rent: ${perKb.toLocaleString("en-US")} stroops per kB, ${size < target ? "under the target" : `${(Number(perKb) / Number(high)).toFixed(0)} times the ${high.toLocaleString("en-US")} it is at the target`}`);
console.log(`One kB of new contract data, kept the shortest time (${Number(week).toLocaleString("en-US")} ledgers, 7 days): ${xlm(kbWeek)} XLM`);
console.log(`A transaction's fee field ends at ${xlm(MAX_FEE)} XLM: room for ${(Number(MAX_FEE) / Number(kbWeek)).toFixed(1)} kB-weeks of new storage in one transaction`);
if (size >= target) console.log("Past the target: a transaction that stores more than that is refused before it is sent, here and in the app.");
