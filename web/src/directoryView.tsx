import { useState, useEffect, useRef } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  ReceiptText,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  Upload,
} from "lucide-react";
import { short } from "./lib";
import { txUrl, usd7 } from "./chain";
import { CustomVault } from "./CustomVault";
import { validate, type Plan } from "./factoryPlan";
import {
  builderRoute,
  registryRoute,
  vaultRoute,
  decodePlan,
  deserialize,
  forWallet,
  maxPlanBytes,
  editLibrary,
  type Change,
  type Identity,
  type VaultKey,
  type Launch,
  within,
} from "./directory";
import { checkEntry, factoryId, launches } from "./directoryTrust";
import type { StudioProps } from "./Studio";
import example from "../../deployments/factory-example-testnet.json";
import "./directory.css";
import keeper from "../../deployments/keeper-testnet.json";
import plan from "../../docs/factory-example.json";
import { CopyButton } from "./ui";
import { StudioHead, utcTime, plainError } from "./ToolRecord";

type Entry = VaultKey | Launch;
const ownerKey = (key: Identity) => key.creator + "/" + key.symbol;
// A scan window in ledgers, as time: one testnet ledger closes about every 5 s.
const span = (ledgers: number) => {
  const minutes = (ledgers * 5) / 60;
  return minutes < 120 ? "last " + Math.max(1, Math.round(minutes)) + " min" : minutes < 2880 ? "last " + Math.round(minutes / 60) + " h" : "last " + Math.round(minutes / 1440) + " d";
};

function useLibrary(wallet?: string) {
  const scope = forWallet(factoryId, wallet);
  function read() {
    try {
      return deserialize(localStorage.getItem(scope));
    } catch {
      return deserialize(null);
    }
  }
  const [library, update] = useState(read);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === scope) update(read());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [scope]);
  function edit(change: Change, entry?: VaultKey) {
    try {
      let current;
      try {
        current = deserialize(localStorage.getItem(scope));
      } catch {
        current = library;
      }
      const next = editLibrary(current, change, entry);
      update(next);
      try {
        localStorage.setItem(scope, JSON.stringify(next));
        setNotice("");
      } catch {
        setNotice("Storage is unavailable. Copy this vault link to keep it.");
      }
    } catch (e) {
      setNotice(plainError(e));
    }
  }
  return { library, edit, notice };
}

// Recorded examples are hints only. Verify the creator, ticker and expected ID
// together before displaying targets. Opening the route rechecks independently.
function BasketPreview({ entry }: { entry: Entry }) {
  const [checked, setChecked] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const recorded = entry.vault === example.vault ? plan.components :
    entry.vault === keeper.vault ? ["AAPL", "MSFT"] : undefined;
  async function verify() {
    setBusy(true);
    setFailed(false);
    try {
      const { config, weights_bps } = await checkEntry(entry.creator, entry.symbol, entry.vault);
      setChecked(config.components.map((k, i) => k + " " + weights_bps[i] / 100 + "%").join(" · "));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return <div className="dir-preview" role="status">
    {checked ? <small><b>Verified targets</b> · {checked}</small> : <>
      {recorded && <small>{recorded.join(" · ")} · recorded</small>}
      <button disabled={busy} onClick={verify}>
        {busy ? "Checking…" : failed ? "Unavailable · retry" : "Verify basket"}
      </button>
    </>}
  </div>;
}

export function VaultDirectory({ wallet }: { wallet?: string }) {
  const { library, edit, notice } = useLibrary(wallet);
  const [tab, select] = useState<"Latest" | "Saved" | "Recent" | "Mine">("Latest");
  const [search, filter] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof launches>>>();
  const [problem, fail] = useState("");
  const [seq, reload] = useState(0);
  useEffect(() => {
    let done = false;
    fail("");
    setResult(undefined);
    within(launches()).then(
      (r) => {
        if (!done) setResult(r);
      },
      () => {
        if (!done)
          fail("Could not load launches from testnet. Local lists and the demo link are still available.");
      },
    );
    return () => {
      done = true;
    };
  }, [seq]);
  const keys = (items: Entry[]) => new Map(items.map((k) => [ownerKey(k), k]));
  const rows = keys(
    tab === "Saved"
      ? library.saved
      : tab === "Recent"
        ? library.recent
        : tab === "Mine"
          ? [...library.saved, ...library.recent, ...(result?.entries ?? [])].filter((k) => k.creator === wallet)
          : [
              ...(result?.entries ?? []),
              ...(!result?.entries.some((k) => k.vault === example.vault) ? [example] : []),
            ],
  );
  const query = search.trim().toUpperCase();
  const entries = [...rows.values()].filter((k) =>
    [k.symbol, k.vault, k.creator].some((t) => t.toUpperCase().includes(query)),
  );
  const saved = keys(library.saved);
  return (
    <div className="o7-factory">
      <StudioHead title="Vault directory">
        <a href={builderRoute} className="chip in">
          <ArrowLeft size={15} /> Build
        </a>
      </StudioHead>
      <section className="card o7-directory">
        <div className="o7-split">
          <div className="o7-presets">
            {(["Latest", "Saved", "Recent", "Mine"] as const)
              .filter((t) => t !== "Mine" || wallet)
              .map((t) => (
                <button key={t} aria-pressed={tab === t} onClick={() => select(t)}>
                  {t}
                </button>
              ))}
          </div>
          <label className="o7-field">
            <Search size={16} />
            <input
              type="search"
              aria-label="Filter vaults"
              placeholder="Ticker, creator or vault"
              value={search}
              onChange={(e) => filter(e.target.value)}
            />
          </label>
        </div>
        <div className="o7-split dir-caption">
          {tab === "Latest" || tab === "Mine" ? (
            <>
              <small>
                {tab === "Mine" ? "Your local entries and recent factory events. " : ""}
                {result
                  ? (result.partial ? "First 200 launches · " : "Launches · ") + span(result.ledgers)
                  : problem || "Reading Stellar testnet…"}
                {tab === "Latest" ? " · sAI demo always listed" : ""}
              </small>
              <button
                className="icon-btn sm"
                aria-label="Refresh directory"
                disabled={!problem && !result}
                onClick={() => reload((x) => x + 1)}
              >
                <RefreshCw size={15} />
              </button>
            </>
          ) : (
            <>
              <small>On this browser · {wallet ? short(wallet) : "Guest"}</small>
              {tab === "Recent" && library.recent.length > 0 && (
                <button className="chip in" onClick={() => edit("clear")}>
                  Clear recent
                </button>
              )}
            </>
          )}
        </div>
        {query && <div className="filter-result" role="status">
          <span>{entries.length} {entries.length === 1 ? "match" : "matches"}</span>
          <button className="chip in" onClick={() => filter("")}>Clear filter</button>
        </div>}
        {notice && <p role="status">{notice}</p>}
        {entries.length > 0 && <div className="dir-caution">
          Tickers can repeat. Check both addresses; opening rechecks the registry and code.
        </div>}
        {entries.map((k) => (
          <div key={ownerKey(k)} className="dir-row">
            <div className="dir-symbol">
              <strong>{k.symbol}</strong> {k.vault === example.vault && <em>Demo</em>}{" "}
              {k.creator === wallet && <em>Yours</em>}
              <BasketPreview key={k.vault} entry={k} />
              {"seed" in k && <small>Initial liquidity {usd7(k.seed, 0)}</small>}
            </div>
            <div className="dir-addresses">
              <span title={k.creator}>Creator {short(k.creator)}<CopyButton text={k.creator} label={"Copy creator of "+k.symbol}/></span>
              <span title={k.vault}>Vault {short(k.vault)}<CopyButton text={k.vault} label={"Copy vault of "+k.symbol}/></span>
            </div>
            <a href={vaultRoute(k)} className="dir-open" aria-label={"Open "+k.symbol+" by "+short(k.creator)}>
              Open <ArrowUpRight size={15} />
            </a>
            {"tx" in k && (
              <a
                className="icon-btn sm"
                href={txUrl(k.tx)}
                title={"Created " + utcTime(Date.parse(k.at) / 1000)}
                target="_blank"
                rel="noreferrer"
                aria-label={"Creation transaction for " + k.symbol + " by " + short(k.creator)}
              >
                <ReceiptText size={16} />
              </a>
            )}
            {saved.has(ownerKey(k)) && (
              <button
                className="icon-btn sm dir-star"
                aria-label={"Unsave " + k.symbol + " by " + short(k.creator)}
                onClick={() => edit("toggle", k)}
              >
                <Star size={16} fill="currentColor" />
              </button>
            )}
          </div>
        ))}
        {!query && (tab === "Latest" || tab === "Mine") && entries.every((k) => k.vault === example.vault) && (
          <a href={builderRoute} className="dir-row dir-new">
            <Plus size={18} aria-hidden />
            <span>
              <strong>Launch your own index</strong>
              <small>Pick stocks and weights, then fund it in one transaction.</small>
            </span>
            <ArrowRight size={16} aria-hidden />
          </a>
        )}
        {!entries.length && (
          <p role="status">
            {query
              ? "No matching entries."
              : tab === "Saved"
                ? "Open a verified vault and tap Save to keep it here."
                : tab === "Recent"
                  ? "Your last 12 verified vaults will appear here."
                  : "No launches found in this list."}
          </p>
        )}
        <p>
          For older vaults, use the creator
          and ticker lookup in <a href={builderRoute}>Build</a>.
        </p>
      </section>
    </div>
  );
}

function Bookmark({ item, wallet }: { item: VaultKey; wallet?: string }) {
  const { library, edit, notice } = useLibrary(wallet);
  const saved = library.saved.some((k) => ownerKey(k) === ownerKey(item));
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const url = location.origin + location.pathname + vaultRoute(item);
  useEffect(() => {
    edit("visit", item);
  }, [item.vault, wallet]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(t);
  }, [copied]);
  async function share() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setManual(false);
    } catch {
      setManual(true);
    }
  }
  return (
    <section className="dir-tools">
      <div className="o7-split">
        <span>
          <ShieldCheck size={17} /> Registry &amp; code checked
        </span>
        <div>
          <button className="chip in" onClick={() => edit("toggle", item)} aria-pressed={saved}>
            <Star size={14} fill={saved ? "currentColor" : "none"} />
            {saved ? "Saved" : "Save"}
          </button>
          <button className="chip in" onClick={share}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? "Copied" : "Copy link"}
          </button>
          <a className="chip in" href={registryRoute}>
            Directory <ArrowUpRight size={14} />
          </a>
        </div>
      </div>
      <details className="dir-identity">
        <summary>Show full addresses</summary>
        <small>Creator</small>
        <code>{item.creator}</code>
        <small>Vault</small>
        <code>{item.vault}</code>
      </details>
      {manual && (
        <input
          className="o7-field"
          aria-label="Vault link"
          readOnly
          value={url}
          onFocus={(e) => e.target.select()}
          autoFocus
        />
      )}
      {notice && <small role="status">{notice}</small>}
    </section>
  );
}

type VaultProps = Pick<StudioProps, "account" | "onboard"> & { entry: Identity | "invalid"; receipt?: string };
export function VerifiedVault({ entry, account, onboard, receipt }: VaultProps) {
  const [item, show] = useState<VaultKey>();
  const [problem, fail] = useState("");
  const [seq, reload] = useState(0);
  const creator = entry === "invalid" ? "" : entry.creator;
  const symbol = entry === "invalid" ? "" : entry.symbol;
  useEffect(() => {
    if (!creator || !symbol) return;
    let done = false;
    fail("");
    checkEntry(creator, symbol).then(
      (x) => {
        if (!done) show({ creator, symbol, vault: x.vault });
      },
      (e) => {
        if (!done) fail(plainError(e));
      },
    );
    return () => {
      done = true;
    };
  }, [creator, symbol, seq]);
  if (!item)
    return (
      <div className="o7-factory">
      <StudioHead title={symbol || "Vault"} sub="Index vault on testnet">
        <a className="chip in" href={builderRoute}>
          <ArrowLeft size={14} /> Build
        </a>
      </StudioHead>
      <section className="card center o7-directory">
        {receipt && (
          <a href={txUrl(receipt)} target="_blank" rel="noreferrer">
            Created · View transaction
          </a>
        )}
        {entry === "invalid" ? (
          <p className="down" role="alert">
            Invalid vault link. Check the public creator address and ticker.
          </p>
        ) : problem ? (
          <>
            <p className="down" role="alert">
              Unable to verify {symbol}. {problem}
            </p>
            <button className="chip in" onClick={() => reload((x) => x + 1)}>
              <RefreshCw size={14} /> Retry verification
            </button>
          </>
        ) : (
          <p role="status">
            <LoaderCircle size={16} className="spin-ico" /> Checking registry, code and policy for {symbol}…
          </p>
        )}
        <a className="chip in" href={registryRoute}>Vault directory</a>
      </section>
      </div>
    );
  return (
    <CustomVault
      key={item.vault + (account?.address ?? "guest")}
      id={item.vault}
      owner={item.creator}
      ticker={item.symbol}
      account={account}
      onboard={onboard}
      back={() => {
        location.hash = builderRoute;
      }}
      toolbar={<Bookmark item={item} wallet={account?.address} />}
      launchTx={receipt}
    />
  );
}

export function ImportPlan({ apply, disabled }: { apply: (p: Plan) => void; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, warn] = useState("");
  const [pending, review] = useState<Plan>();
  const [loading, wait] = useState(false);
  useEffect(() => {
    if (disabled) review(undefined);
  }, [disabled]);
  async function read(file: File) {
    warn("");
    review(undefined);
    wait(true);
    try {
      if (file.size > maxPlanBytes) throw Error("Use a JSON plan of 16 KB or less.");
      review(decodePlan(await file.text(), validate));
    } catch (e) {
      warn(plainError(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="chip in"
        disabled={disabled || loading}
        onClick={() => input.current?.click()}
      >
        <Upload size={14} /> Import
      </button>
      <input
        hidden
        type="file"
        ref={input}
        aria-label="Import basket file"
        accept=".json,application/json"
        disabled={disabled || loading}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void read(f);
        }}
      />
      {error && (
        <small role="alert" className="dir-message down">
          {error}
        </small>
      )}
      {pending && !disabled && (
        <div className="dir-message" role="group" aria-label="Plan preview">
          <strong>
            {pending.symbol} · {pending.seed_usdc.toLocaleString("en-US")} test USDC
          </strong>
          <small>
            {pending.components.map((s, i) => s + " " + pending.weights_bps[i] / 100 + "%").join(" · ")}
          </small>
          <small>
            {pending.fee_bps} bps base fee · {pending.rebalance_interval / 86400} days
          </small>
          <button
            className="chip in"
            onClick={() => {
              apply(pending);
              review(undefined);
            }}
          >
            Replace draft
          </button>
          <button className="chip in" onClick={() => review(undefined)}>
            Cancel
          </button>
        </div>
      )}
    </>
  );
}
