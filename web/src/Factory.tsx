import { useState, useEffect, useMemo, useRef, type CSSProperties } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Download,
  Equal,
  Library,
  LoaderCircle,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { C, D7, NAMES, contractUrl, reader, txUrl } from "./chain";
import { short } from "./lib";
import { reopening } from "./marketStatus";
import { BRAND, Badge } from "./viz";
import type { StudioProps } from "./Studio";
import { callArgs, equal, Plan, presets, symbols, validate, Weights } from "./factoryPlan";
import example from "../../deployments/factory-example-testnet.json";
import { readRoute, registryRoute, vaultRoute, within } from "./directory";
import { checkTemplate, factoryId } from "./directoryTrust";
import { ImportPlan, VaultDirectory, VerifiedVault } from "./directoryView";

import { Titled } from "./ui";
import { StudioHead, plainError } from "./ToolRecord";
const storeKey = "orbit7.studio.basket.v1";
const initial = { symbol: "sAI", weights: presets[0].allocations as Weights, fee: "30", days: "30", seed: "500" };
function load() {
  try {
    const p = JSON.parse(sessionStorage.getItem(storeKey) || "null");
    if (
      p &&
      typeof p.symbol === "string" &&
      p.weights &&
      Object.values(p.weights).every(Number.isInteger) &&
      [p.seed, p.days, p.fee].every((x) => typeof x === "string")
    )
      return p as typeof initial;
  } catch {
    /* optional draft */
  }
  return initial;
}
function download(plan: Plan) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(plan, null, 2) + "\n"], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = plan.symbol + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Factory({ market, account, onboard }: StudioProps) {
  const [draft, update] = useState(load);
  const { weights, symbol, days, fee, seed } = draft;
  const [review, setReview] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  // The price check is the app's 10 s market read: "Waiting" until 15 s pass without one.
  const [late, expire] = useState(false);
  useEffect(() => {
    if (market) return;
    const timer = window.setTimeout(() => expire(true), 15000);
    return () => {
      clearTimeout(timer);
      expire(false);
    };
  }, [!market]);
  const basket = useRef<HTMLFieldSetElement>(null);
  const allocation = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState(() => location.hash);
  const route = readRoute(path);
  const current = useRef(account?.address);
  useEffect(() => {
    current.current = account?.address;
    const navigate = () => setPath(location.hash);
    window.addEventListener("hashchange", navigate);
    return () => {
      current.current = undefined;
      window.removeEventListener("hashchange", navigate);
    };
  }, [account?.address]);
  const [creator, setCreator] = useState("");
  const [lookup, setLookup] = useState("");
  const [lookupErr, setLookupErr] = useState("");
  useEffect(() => {
    try {
      sessionStorage.setItem(storeKey, JSON.stringify(draft));
    } catch {
      /* optional */
    }
  }, [draft]);
  useEffect(() => {
    setReview(false);
    setReceipt("");
    setError("");
  }, [draft, account?.address]);
  const plan: Plan = useMemo(() => {
    const components = symbols.filter((k) => Object.hasOwn(weights, k));
    return {
      components,
      symbol,
      weights_bps: components.map((k) => weights[k]),
      fee_bps: fee === "" ? NaN : Number(fee),
      rebalance_interval: Number(days) * 86400,
      seed_usdc: Number(seed),
    };
  }, [draft]);
  const total = plan.weights_bps.reduce((a, b) => a + b, 0);
  const problem = validate(plan);
  const patch = (changes: Partial<typeof draft>) => update({ ...draft, ...changes });
  function toggle(key: string) {
    const names = new Set(plan.components);
    if (names.has(key)) names.delete(key);
    else names.add(key);
    patch({ weights: equal([...names]) });
  }
  function open(creatorId: string, ticker: string) {
    setLookupErr("");
    try {
      location.hash = vaultRoute({ creator: creatorId.trim(), symbol: ticker.trim() });
    } catch (e) {
      setLookupErr(plainError(e));
    }
  }
  function importPlan(p: Plan) {
    update({
      symbol: p.symbol,
      weights: Object.fromEntries(p.components.map((sym, i) => [sym, p.weights_bps[i]])),
      fee: String(p.fee_bps),
      days: String(p.rebalance_interval / 86400),
      seed: String(p.seed_usdc),
    });
  }
  async function create() {
    if (!account || !review || problem || !factoryId || pending) return;
    setError("");
    setPending(true);
    try {
      const args = callArgs(plan, account.address);
      const [verdict, existing, balance] = await within(
        Promise.all([
          reader(C.guard).then((v) => v.verdict({ assets: plan.components })),
          checkTemplate()
            .then(() => reader(factoryId))
            .then((f) => f.lookup({ creator: account.address, symbol })),
          reader(C.usd).then((u) => u.balance({ id: account.address })),
        ]),
      );
      if (verdict.result.reason !== 0)
        throw Error("PriceGuard has paused this basket. Wait for a new valid quote before launching.");
      if (existing.result) throw Error("You already deployed this ticker. Open it below.");
      if (BigInt(balance.result) < BigInt(plan.seed_usdc) * D7)
        throw Error("Insufficient test USDC. Lower the seed or refill your wallet.");
      if (current.current !== account.address || location.hash !== path) return;
      const tx = await account.send(async (w) => (await w.at(factoryId)).create(args));
      setReceipt(tx);
      setReview(false);
      setCreator(account.address);
      setLookup(symbol);
      if (current.current === account.address && location.hash === path) open(account.address, symbol);
    } catch (e) {
      setError(plainError(e, "factory"));
    } finally {
      setPending(false);
    }
  }
  if (route === "directory") return <VaultDirectory key={account?.address || "guest"} wallet={account?.address} />;
  if (route !== "build")
    return (
      <VerifiedVault
        key={path}
        entry={route}
        account={account}
        onboard={onboard}
        receipt={route !== "invalid" && creator === route.creator && lookup === route.symbol ? receipt : undefined}
      />
    );
  const status = !factoryId
    ? "No testnet factory configured. Export this plan to use the CLI."
    : !market
      ? late ? "Price check unavailable. Retrying every 10 s." : "Waiting for a live price check."
      : market.nav.state !== 0
        ? "Market closed." + (reopening(market.nav.next_open) ? " Opens " + reopening(market.nav.next_open) + "." : "") + " Save the plan and launch then."
        : "";
  return (
    <div className="o7-factory">
      <StudioHead title="Build" sub="Launch your own stock index on testnet.">
          <button
            className="chip in"
            disabled={pending}
            onClick={() => {
              location.hash = registryRoute;
            }}
          >
            <Library size={15} />
            Vault directory
          </button>
          <button className="chip in" disabled={pending} onClick={() => open(example.creator, example.symbol)}>
            Open sAI demo vault <ArrowUpRight size={14} />
          </button>
      </StudioHead>
      {lookupErr && (
        <span className="down" role="alert">
          {lookupErr}
        </span>
      )}
      <div className="o7-layout">
        <section className="main">
          <fieldset ref={basket} className="card basket-editor" tabIndex={-1} disabled={pending || review}>
            <div className="o7-split">
              <h2>Choose your basket</h2>
              <button
                className="chip in"
                disabled={!plan.components.length}
                onClick={() => patch({ weights: equal(plan.components) })}
              >
                <Equal size={15} /> Equal weights
              </button>
            </div>
            <div className="o7-presets">
              {presets.map((p) => (
                <button
                  key={p.symbol}
                  aria-pressed={
                    symbol === p.symbol && symbols.every((k) => weights[k] === (p.allocations as Weights)[k])
                  }
                  onClick={() => patch({ symbol: p.symbol, weights: { ...p.allocations } })}
                >
                  {p.name}
                </button>
              ))}
            </div>
            <div className="allocation-track">
              <div role="status" className="o7-split">
                <span>{plan.components.length} selected</span>
                <button type="button" className="jump-plan" onClick={() => {
                  allocation.current?.focus({ preventScroll: true });
                  allocation.current?.scrollIntoView({ block: "start" });
                }}>Summary ↓</button>
                <strong className={total === 10000 ? "up" : "down"}>
                  {total === 10000 ? "100% allocated" : (total / 100).toFixed(2) + "% of 100%"}
                </strong>
              </div>
              <div className="weight-bar" aria-hidden>
                {plan.components.map((key, i) => <i key={key} style={{background: BRAND[key], width: plan.weights_bps[i]/100+"%"}}/>)}
              </div>
            </div>
            <small>Adding or removing a stock resets the split to equal weights.</small>
            <div className="o7-rows">
              {symbols.map((key) => {
                const active = Object.hasOwn(weights, key);
                const set = (n: number) =>
                  patch({ weights: { ...weights, [key]: Math.min(10000, Math.max(0, n)) } });
                return (
                  <div key={key} className={"o7-row" + (active ? "" : " is-off")}>
                    <button
                      className="o7-name"
                      aria-pressed={active}
                      title={(active ? "Remove " : "Add ") + key}
                      onClick={() => toggle(key)}
                    >
                      <Badge sym={key} size={32} />
                      <span>
                        <b>{key}</b>
                        <small>{NAMES[key]}</small>
                      </span>
                    </button>
                    {active ? (
                      <>
                        <input
                          type="range"
                          aria-label={key + " allocation"}
                          aria-valuetext={weights[key] / 100 + "%"}
                          min={0}
                          max={10000}
                          step={1}
                          value={weights[key]}
                          style={{ accentColor: BRAND[key], "--c": BRAND[key], "--p": weights[key] / 100 + "%" } as CSSProperties}
                          onChange={(e) => set(Number(e.target.value))}
                        />
                        <label className="o7-field">
                          <input
                            aria-label={key + " percent"}
                            inputMode="decimal"
                            type="number"
                            min="0"
                            max="100"
                            step=".01"
                            value={weights[key] / 100 || ""}
                            onChange={(e) => set(Math.round(Number(e.target.value) * 100))}
                          />
                          %
                        </label>
                      </>
                    ) : (
                      <span className="o7-unused" aria-hidden />
                    )}
                    <button
                      className="icon-btn sm"
                      aria-label={(active ? "Exclude " : "Include ") + key}
                      onClick={() => toggle(key)}
                    >
                      {active ? <X size={15} /> : <Plus size={16} />}
                    </button>
                  </div>
                );
              })}
            </div>
          </fieldset>
          <fieldset className="card" disabled={pending || review}>
            <Titled title="Launch settings">
              Rebalancing becomes available after this interval. A keeper or a user must submit it. The creator can
              pause buys and new liquidity.
            </Titled>
            <div className="o7-inputs">
              <label>
                Ticker
                <span className="o7-field o7-ticker">
                  <b aria-hidden>s</b>
                  <input
                    aria-label="Ticker"
                    maxLength={9}
                    value={symbol.slice(1)}
                    onChange={(e) =>
                      patch({ symbol: "s" + e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })
                    }
                  />
                </span>
              </label>
              <label>
                Initial liquidity
                <span className="o7-field">
                  <input
                    type="number"
                    min={25}
                    max={1000000}
                    value={seed}
                    onChange={(e) => patch({ seed: e.target.value })}
                  />
                  USDC
                </span>
              </label>
            </div>
            <details className="tool-extra">
              <summary>Rebalance &amp; fees · {days} days · {fee} bps</summary>
              <div className="o7-inputs">
              <label>
                Rebalance every
                <span className="o7-field">
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={days}
                    onChange={(e) => patch({ days: e.target.value })}
                  />
                  days
                </span>
              </label>
              <label>
                Base fee
                <span className="o7-field">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={fee}
                    onChange={(e) => patch({ fee: e.target.value })}
                  />
                  bps
                </span>
              </label>
              </div>
            </details>
          </fieldset>
        </section>
        <aside className="main">
          <div ref={allocation} tabIndex={-1} className="card o7-summary">
            {!review && <button type="button" className="jump-plan" onClick={() => {
              basket.current?.focus({ preventScroll: true });
              basket.current?.scrollIntoView({ block: "start" });
            }}>↑ Edit weights</button>}
            <div className="o7-split">
              <Titled inline title={review ? "Review launch" : "Allocation"}>
                <ShieldCheck size={15} /> Buy fees rise as the pool fills. 20% of fees fund a reserve. Wider price gaps
              lower the issuance limit.
              </Titled>
              <ImportPlan disabled={pending || review} apply={importPlan} />
              <button className="chip in" disabled={!!problem} onClick={() => download(plan)}>
                <Download size={14} /> JSON
              </button>
            </div>
            <div className="o7-ring">
              {/* Ticker labels sit outside the ring so close brand colours (MSFT, GOOGL) stay tellable apart. */}
              <svg viewBox="-44 -22 288 244" aria-hidden="true">
                {/* the track marks what is still unallocated; once full, the gaps between segments stay clear */}
                {total < 10000 && <circle cx="100" cy="100" r="85" fill="none" stroke="var(--line)" strokeWidth="14" />}
                {plan.components.map((k, i) => {
                  const width = (weights[k] / Math.max(total, 10000)) * 100;
                  const start =
                    (plan.weights_bps.slice(0, i).reduce((a, b) => a + b, 0) / Math.max(total, 10000)) * 100;
                  const gap = plan.components.length > 1 ? 1.1 : 0;
                  const angle = ((start + width / 2) / 100) * 2 * Math.PI - Math.PI / 2;
                  const cos = Math.cos(angle);
                  return (
                    <g key={k}>
                      <circle
                        cx="100"
                        cy="100"
                        r="85"
                        pathLength="100"
                        fill="none"
                        stroke={BRAND[k]}
                        strokeWidth="14"
                        strokeDasharray={Math.max(0, width - gap) + " 100"}
                        strokeDashoffset={-start}
                        transform="rotate(-90 100 100)"
                      />
                      {width >= 6 && (
                        <text
                          className="o7-ring-label"
                          x={100 + 104 * cos}
                          y={100 + 104 * Math.sin(angle)}
                          textAnchor={cos > 0.35 ? "start" : cos < -0.35 ? "end" : "middle"}
                          dominantBaseline="middle"
                        >
                          {k}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
              <div>
                <b>{symbol}</b>
                <small>{plan.components.length} stocks</small>
              </div>
            </div>
            <div className="o7-legend">
              {plan.components.map((k) => (
                <span key={k}>
                  <i style={{ background: BRAND[k] }} />
                  {k} {weights[k] / 100}%
                </span>
              ))}
            </div>
            <dl className="o7-facts">
              <dt>Launch NAV</dt>
              <dd>$100.00</dd>
              <dt>Initial LP deposit</dt>
              <dd>{Number(seed).toLocaleString("en-US")} USDC</dd>
              <dt>Buy fee range</dt>
              <dd>
                {Number(fee)}–{Number(fee) + 100} bps
              </dd>
              <dt>Sale fee</dt>
              <dd>{Number(fee)} bps</dd>
            </dl>
            <p>
              No shares bought · the first LP can lose the whole deposit.{" "}
              <a href="#studio/risk">
                Stress test <ArrowUpRight size={13} />
              </a>
            </p>
            {factoryId && (
              <a className="o7-proof" href={contractUrl(factoryId)} target="_blank" rel="noreferrer">
                Factory {short(factoryId)} <ArrowUpRight size={14} />
              </a>
            )}
            {problem && (
              <p role="alert" className="down">
                {problem}
              </p>
            )}
            {status && <p>{status}</p>}
            {review && account && (
              <p>
                Authorize {short(account.address)} to create {symbol} and deposit {seed} test USDC in one
                transaction.
              </p>
            )}
            {!account && onboard}
            {account && !receipt && (
              <button
                className="cta"
                disabled={!!problem || !!status || pending}
                onClick={() => (review ? create() : setReview(true))}
              >
                {pending ? <LoaderCircle className="spin-ico" /> : review ? "Create & fund index" : "Review index"}{" "}
                {!pending && <ArrowRight size={18} />}
              </button>
            )}
            {review && !pending && (
              <button className="ghost" onClick={() => setReview(false)}>
                Edit plan
              </button>
            )}
            {error && (
              <p role="alert" className="down">
                {error}
              </p>
            )}
            {receipt && (
              <a className="up" href={txUrl(receipt)} target="_blank" rel="noreferrer">
                <Check size={16} /> Created · View transaction
              </a>
            )}
          </div>
          <details className="tool-extra">
            <summary>Find a vault by creator and ticker</summary>
          <form
            className="card o7-open"
            onSubmit={(e) => {
              e.preventDefault();
              void open(creator || account?.address || "", lookup || symbol);
            }}
          >
            <h2>Open an existing index</h2>
            <p>Tickers belong to individual creators. Check both fields before trading.</p>
            <label>
              Creator address
              <input
                placeholder={account?.address || "G… or C…"}
                value={creator}
                onChange={(e) => setCreator(e.target.value)}
                required={!account}
              />
            </label>
            <label>
              Index ticker
              <input placeholder={symbol} value={lookup} onChange={(e) => setLookup(e.target.value)} />
            </label>
            <button className="ghost" disabled={!factoryId || pending}>
              <Search size={16} />
              Find vault
            </button>
            {lookupErr && <span className="down">{lookupErr}</span>}
          </form>
          </details>
        </aside>
      </div>
    </div>
  );
}
