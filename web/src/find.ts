// Finding a stock or a coin by what somebody types: its ticker, its name, or the name it goes by in
// Korean, whole or half typed, in the wrong keyboard layout, or misspelt. Pure, so that the tests can
// read it; the page's words stay in English.
//
// Everything is compared as keystrokes. A Hangul syllable is the two or three keys it is typed with on
// a Korean keyboard, so a syllable still being composed is a prefix of the word it will become, and a
// word typed with the keyboard in the other language is the same keys.

/** Other names than the ticker and the title. */
const ALSO: Record<string, string[]> = {
  AAPL: ["애플", "iphone"], MSFT: ["마이크로소프트", "마소", "windows"], NVDA: ["엔비디아"], AMZN: ["아마존", "aws"], META: ["메타", "페이스북", "facebook", "instagram"],
  TSLA: ["테슬라"], GOOGL: ["구글", "알파벳", "google", "youtube"],
  AMD: ["에이엠디", "암드"], AVGO: ["브로드컴"], TSM: ["티에스엠씨", "대만반도체", "taiwan semiconductor"], ASML: ["에이에스엠엘"], QCOM: ["퀄컴"], INTC: ["인텔"], MU: ["마이크론"],
  ARM: ["에이알엠", "암"], MRVL: ["마벨"], SMCI: ["슈퍼마이크로", "super micro"],
  NFLX: ["넷플릭스"], PLTR: ["팔란티어"], CRWD: ["크라우드스트라이크"], ORCL: ["오라클"], ADBE: ["어도비", "photoshop"], CRM: ["세일즈포스"], IBM: ["아이비엠"], RDDT: ["레딧"],
  COIN: ["코인베이스"], HOOD: ["로빈후드"], MSTR: ["스트래티지", "마이크로스트래티지", "microstrategy"], CRCL: ["서클", "usdc"], PYPL: ["페이팔"], JPM: ["제이피모건", "jp morgan", "chase"],
  LLY: ["일라이릴리", "릴리"], MRNA: ["모더나"], COST: ["코스트코"], BABA: ["알리바바"], SPY: ["에스앤피", "sp500", "s and p"], QQQ: ["나스닥"],
  BTC: ["비트코인"], ETH: ["이더리움", "이더"], XLM: ["스텔라루멘", "lumens"], SOL: ["솔라나"], BNB: ["바이낸스", "비앤비", "binance"], XRP: ["리플", "엑스알피", "ripple"],
  DOGE: ["도지코인"], ADA: ["카르다노", "에이다"], LINK: ["체인링크"], AVAX: ["아발란체"], SUI: ["수이"], LTC: ["라이트코인"],
};

/** What the list can be narrowed to, in the order shown. Everything is under All and in the search. */
export const THEMES: [string, string[]][] = [
  ["Big 7", ["AAPL", "MSFT", "NVDA", "AMZN", "META", "TSLA", "GOOGL"]],
  ["Coins", ["BTC", "ETH", "XLM", "SOL", "BNB", "XRP", "DOGE", "ADA", "LINK", "AVAX", "SUI", "LTC"]],
  ["AI", ["NVDA", "MSFT", "GOOGL", "META", "PLTR", "AVGO", "AMD", "TSM"]],
  ["Chips", ["NVDA", "AMD", "AVGO", "TSM", "ASML", "QCOM", "INTC", "MU", "ARM", "MRVL", "SMCI"]],
  ["Software", ["MSFT", "PLTR", "CRWD", "ORCL", "ADBE", "CRM", "IBM"]],
  ["Finance", ["COIN", "HOOD", "MSTR", "CRCL", "PYPL", "JPM"]],
  ["Consumer", ["AMZN", "COST", "BABA", "NFLX", "RDDT"]],
  ["Health", ["LLY", "MRNA"]],
];

const LEAD = "r,r,s,e,e,f,a,q,q,t,t,d,w,w,c,z,x,v,g".split(",");
const VOWEL = "k,o,i,o,j,p,u,p,h,hk,ho,hl,y,n,nj,np,nl,b,m,ml,l".split(",");
const TAIL = ",r,r,rt,s,sw,sg,e,f,fr,fa,fq,ft,fx,fv,fg,a,q,qt,t,t,d,w,c,z,x,v,g".split(",");
/** The jamo standing alone, ㄱ to ㅣ. The first thirty are consonants. */
const ALONE = "r,r,rt,s,sw,sg,e,e,f,fr,fa,fq,ft,fx,fv,fg,a,q,q,qt,t,t,d,w,w,c,z,x,v,g".split(",").concat(VOWEL);
const isSyllable = (c: number) => c >= 0xac00 && c <= 0xd7a3;
const isJamo = (c: number) => c >= 0x3131 && c <= 0x3163;

/** `text` as the keys that type it: letters and digits, nothing else. */
export function keysOf(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFC").toLowerCase()) {
    const c = ch.codePointAt(0)!;
    if (isSyllable(c)) { const n = c - 0xac00; out += LEAD[Math.floor(n / 588)] + VOWEL[Math.floor((n % 588) / 28)] + TAIL[n % 28]; }
    else if (isJamo(c)) out += ALONE[c - 0x3131];
    else if (/[a-z0-9]/.test(ch)) out += ch;
  }
  return out;
}
const hasHangul = (s: string) => /[\u3131-\u3163\uac00-\ud7a3]/.test(s.normalize("NFC"));
const leads = (s: string) => [...s].map((c) => c.codePointAt(0)!).filter(isSyllable).map((c) => LEAD[Math.floor((c - 0xac00) / 588)]).join("");

type Word = { keys: string; ko: boolean; first: string; ticker: boolean; starts: number[] };
export type Entry = { key: string; words: Word[] };
/** One thing that can be found: its ticker, its title and the other names it goes by. */
export function entry(key: string, title: string): Entry {
  const word = (text: string, ticker: boolean): Word => {
    let at = 0;
    const starts = text.split(/[\s&.-]+/).map((w) => { const from = at; at += keysOf(w).length; return from; });
    return { keys: keysOf(text), ko: hasHangul(text), first: leads(text), ticker, starts };
  };
  return { key, words: [word(key, true), word(title, false), ...(ALSO[key] ?? []).map((a) => word(a, false))].filter((w) => w.keys) };
}

/** How far `q` is from the nearest beginning of `s`: letters missed, added, changed or swapped. */
export function off(q: string, s: string): number {
  let two: number[] = [], one = Array.from({ length: s.length + 1 }, (_, j) => j);
  for (let i = 1; i <= q.length; i++) {
    const row = [i];
    for (let j = 1; j <= s.length; j++) {
      row[j] = Math.min(one[j] + 1, row[j - 1] + 1, one[j - 1] + (q[i - 1] === s[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && q[i - 1] === s[j - 2] && q[i - 2] === s[j - 1]) row[j] = Math.min(row[j], two[j - 2] + 1);
    }
    two = one; one = row;
  }
  return Math.min(...one);
}

const NO = 99;
/** How well a word answers `q`: 0 is the word itself; 99 is not at all. */
const rank = (q: string, w: Word) => (w.keys === q ? 0 : w.keys.startsWith(q) ? (w.ticker ? 1 : 2) : w.starts.some((i) => w.keys.startsWith(q, i)) ? 3 : q.length > 1 && w.keys.includes(q) ? 4 : NO);
const best = (list: Entry[], how: (w: Word) => number) => list
  .map((e, i) => ({ e, i, at: Math.min(...e.words.map(how)) }))
  .filter((x) => x.at < NO)
  .sort((a, b) => a.at - b.at || a.i - b.i);

/**
 * What `text` finds in `list`, the best first and, among equals, in the list's own order. Names that
 * hold what was typed come first; only when there are none is it read as typed in the other keyboard
 * layout, and only then as a slip of the fingers.
 */
export function search(list: Entry[], text: string): string[] {
  const q = keysOf(text);
  if (!q) return text.trim() ? [] : list.map((e) => e.key);
  const ko = hasHangul(text);
  // Consonants alone (ㅇㅂㄷㅇ) are the first letters of a Korean name's syllables.
  const firsts = ko && [...text.normalize("NFC")].every((c) => /[\s\u3131-\u314e]/.test(c));
  let got = best(list, (w) => (w.ko !== ko ? NO : Math.min(rank(q, w), firsts && w.first.startsWith(q) ? (w.first === q ? 1 : 2) : NO)));
  if (!got.length && q.length > 1) got = best(list, (w) => (w.ko === ko ? NO : rank(q, w)));
  if (!got.length && q.length > 2) {
    const most = ko ? Math.max(1, Math.min(4, Math.floor(q.length / 4))) : Math.min(3, Math.floor(q.length / 3));
    const near = best(list, (w) => { if (w.ko !== ko || w.keys.length < 3) return NO; const d = Math.min(...w.starts.map((i) => off(q, w.keys.slice(i)))); return d <= most ? d : NO; });
    got = near.filter((x) => x.at === near[0].at);
  }
  return got.map((x) => x.e.key);
}
