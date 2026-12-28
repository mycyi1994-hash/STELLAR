import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { THEMES, entry, keysOf, off, search } from "../src/find.ts";

const read = (f) => JSON.parse(readFileSync(new URL(`../../deployments/${f}`, import.meta.url), "utf8")).tokens.filter((t) => t.components.length === 1).map((t) => [t.components[0], t.title]);
const SEVEN = [["AAPL", "Apple"], ["MSFT", "Microsoft"], ["NVDA", "NVIDIA"], ["AMZN", "Amazon"], ["META", "Meta"], ["TSLA", "Tesla"], ["GOOGL", "Alphabet"]];
const ALL = [...SEVEN, ...read("coins-testnet.json"), ...read("demo-testnet.json")];
const LIST = ALL.map(([k, t]) => entry(k, t));
const first = (q) => search(LIST, q)[0];

test("a syllable is the keys it is typed with", () => {
  assert.equal(keysOf("엔비디아"), "dpsqleldk");
  assert.equal(keysOf("ㅇㅂ"), "dq");
  assert.equal(keysOf("S&P 500"), "sp500");
  // As macOS hands it over: the jamo apart.
  assert.equal(keysOf("테슬라".normalize("NFD")), keysOf("테슬라"));
});

test("every ticker and every title finds its own first", () => {
  for (const [k, t] of ALL) {
    assert.equal(first(k), k);
    assert.equal(first(k.toLowerCase()), k);
    assert.equal(first(t), k, t);
  }
});

test("Korean names, whole, half typed, by their first consonants", () => {
  for (const [q, k] of [["엔비디아", "NVDA"], ["비트코인", "BTC"], ["애플", "AAPL"], ["구글", "GOOGL"], ["스텔라", "XLM"], ["리플", "XRP"], ["나스닥", "QQQ"], ["팔란티어", "PLTR"],
    ["엔", "NVDA"], ["엔ㅂ", "NVDA"], ["텟", "TSLA"], ["ㅇㅂㄷㅇ", "NVDA"], ["ㅂㅌㅋㅇ", "BTC"], ["ㅌㅅㄹ", "TSLA"]]) assert.equal(first(q), k, q);
  // Every one of them has one.
  for (const e of LIST) assert.ok(e.words.some((w) => w.ko), e.key);
});

test("the wrong keyboard layout", () => {
  assert.equal(first("dpsqleldk"), "NVDA");
  assert.equal(first("ㅁㅔㅔㅣㄷ"), "AAPL");
  assert.equal(first("qlxmzhdls"), "BTC");
});

test("a slip of the fingers", () => {
  assert.equal(off("nvida", "nvidia"), 1);
  assert.equal(off("tsela", "tesla"), 1);
  for (const [q, k] of [["nvida", "NVDA"], ["tsela", "TSLA"], ["bitcion", "BTC"], ["etherium", "ETH"], ["amazom", "AMZN"], ["palentir", "PLTR"], ["microsft", "MSFT"], ["엔비디어", "NVDA"], ["테술라", "TSLA"], ["비트코잉", "BTC"], ["펠란티어", "PLTR"]]) assert.equal(first(q), k, q);
  // And not for just anything.
  for (const q of ["zzzz", "qwertyuiop", "ㅋㅋㅋㅋ", "!!!", "뷁뷁"]) assert.deepEqual(search(LIST, q), [], q);
});

test("the best answer first, the rest after", () => {
  assert.equal(first("coin"), "COIN");
  assert.ok(search(LIST, "coin").includes("BTC"));
  assert.equal(first("a"), "AAPL");
  assert.deepEqual(search(LIST, ""), ALL.map(([k]) => k));
  assert.deepEqual(search(LIST, "  "), ALL.map(([k]) => k));
});

test("a theme holds only what is offered", () => {
  const known = new Set(ALL.map(([k]) => k));
  for (const [t, list] of THEMES) { assert.equal(new Set(list).size, list.length, t); for (const s of list) assert.ok(known.has(s), `${t}: ${s}`); }
});

test("a thousand of them are searched between two keystrokes", () => {
  const many = Array.from({ length: 1000 }, (_, i) => entry(`T${i}`, `Company number ${i}`)).concat(LIST);
  const t = performance.now();
  for (const q of ["n", "nvidia", "엔비디아", "nvidai", "zzzzzz"]) search(many, q);
  assert.ok(performance.now() - t < 1000);
  assert.equal(search(many, "엔비디아")[0], "NVDA");
});
