import { useState, useEffect, useRef } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock3,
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
  parseLookup,
  within,
} from "./directory";
import { checkEntry, factoryBehind, factoryId, launches } from "./directoryTrust";
import { nyTime, reopening } from "./marketStatus";
import { BRAND } from "./viz";
import type { StudioProps } from "./Studio";
import example from "../../deployments/factory-example-testnet.json";
import "./directory.css";
import keeper from "../../deployments/keeper-testnet.json";
import plan from "../../docs/factory-example.json";
import { NetStatus } from "./ui";
import { StudioHead, isSlow, plainError } from "./ToolRecord";

type Entry = VaultKey | Launch;

/** Copy an address; the result is announced ("Copied") as well as shown on the icon. */
function CopyAddr({ text, label }: { text: string; label: string }) {
  const [state, set] = useState<"" | "Copied" | "Copy failed. Select the address to copy it.">("");
  useEffect(() => {
    if (!state) return;
    const t = setTimeout(() => set(""), 2000);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <>
      <button
        className="icon-btn sm"
        aria-label={label}
        title={label}
        onClick={() => navigator.clipboard.writeText(text).then(() => set("Copied"), () => set("Copy failed. Select the address to copy it."))}
      >
        {state === "Copied" ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
      </button>
      <span role="status" className="st-sr">{state}</span>
    </>
  );
}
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
// Verification state for one listed vault: the recorded basket shows until a live read replaces it.
function useVerify(entry: Entry) {
  const [checked, setChecked] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const recorded = entry.vault === example.vault ? plan.components :
    entry.vault === keeper.vault ? ["AAPL", "MSFT"] : undefined;
  async function verify() {
    setBusy(true);
    setFailed("");
    try {
      const { config, weights_bps } = await checkEntry(entry.creator, entry.symbol, entry.vault);
      setChecked(config.components.map((k, i) => k + " " + weights_bps[i] / 100 + "%").join(" · "));
    } catch (e) {
      setFailed(plainError(e) || "Unable to verify");
    } finally {
      setBusy(false);
    }
  }
  return { checked, busy, failed, recorded, verify };
}

function DirRow({ k, wallet, saved, toggle }: { k: Entry; wallet?: string; saved: boolean; toggle: () => void }) {
  const v = useVerify(k);
  return (
    <div className="dir-row">
      <div className="dir-symbol">
        <strong>{k.symbol}</strong> {k.vault === example.vault && <em>Demo</em>}{" "}
        {k.creator === wallet && <em>Yours</em>}
        <small role="status">
          {v.checked ? <><b>Verified</b> · {v.checked}</> : v.recorded ? v.recorded.join(" · ") + " · recorded" : ""}
          {"seed" in k && (v.checked || v.recorded ? " · " : "") + "Seed " + usd7(k.seed, 0)}
        </small>
        {/* the launch time in the app's one clock (it was a UTC tooltip on the receipt icon) */}
        {"at" in k && <small>Created {nyTime(Date.parse(k.at) / 1000, { date: true })}</small>}
        {v.failed && <small className="dir-fail" role="alert">{v.failed}</small>}
      </div>
      <div className="dir-addresses">
        <span title={k.creator}>Creator <code>{short(k.creator)}</code><CopyAddr text={k.creator} label={"Copy creator of "+k.symbol}/></span>
        <span title={k.vault}>Vault <code>{short(k.vault)}</code><CopyAddr text={k.vault} label={"Copy vault of "+k.symbol}/></span>
      </div>
      <div className="dir-actions">
        {!v.checked && factoryBehind && <span className="dir-wait">Verifies at market open</span>}
        {!v.checked && !factoryBehind && (
          <button className="chip in" disabled={v.busy} onClick={v.verify}>
            {v.busy ? "Checking…" : v.failed ? <><AlertTriangle size={14} aria-hidden /> Can't verify · Retry</> : "Verify basket"}
          </button>
        )}
        <a href={vaultRoute(k)} className="dir-open" aria-label={"Open "+k.symbol+" by "+short(k.creator)}>
          Open <ArrowRight size={15} />
        </a>
        {"tx" in k && (
          <a
            className="icon-btn sm"
            href={txUrl(k.tx)}
            title="Creation transaction"
            target="_blank"
            rel="noreferrer"
            aria-label={"Creation transaction for " + k.symbol + " by " + short(k.creator)}
          >
            <ReceiptText size={16} />
          </a>
        )}
        {saved && (
          <button
            className="icon-btn sm dir-star"
            aria-label={"Unsave " + k.symbol + " by " + short(k.creator)}
            onClick={toggle}
          >
            <Star size={16} fill="currentColor" />
          </button>
        )}
      </div>
    </div>
  );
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
      (e) => {
        if (!done) fail(isSlow(e) ? "Testnet slow" : "Testnet unreachable");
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
  // "address ticker" typed into the filter opens that vault directly when nothing listed matches.
  const lookup = parseLookup(search);
  const entries = [...rows.values()].filter((k) =>
    [k.symbol, k.vault, k.creator].some((t) => t.toUpperCase().includes(query)),
  );
  const saved = keys(library.saved);
  return (
    <div className="o7-factory">
      <StudioHead title="Vault directory" sub="Index vaults launched on testnet" />
      <section className="card o7-directory">
        <div className="o7-split">
          <div className="o7-presets st-seg dir-tabs">
            {(["Latest", "Saved", "Recent", "Mine"] as const)
              .filter((t) => t !== "Mine" || wallet)
              .map((t) => (
                <button key={t} aria-pressed={tab === t} onClick={() => select(t)}>
                  {t}
                </button>
              ))}
          </div>
          <label className="o7-field dir-search">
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
              {problem ? (
                <NetStatus slow={problem === "Testnet slow"} retry={() => reload((x) => x + 1)} />
              ) : (
                <>
                  <small>
                    {result
                      ? (result.partial ? "First 200 launches" : "Launches") + " in the " + span(result.ledgers) + " · tickers can repeat, check the creator"
                      : "Reading Stellar testnet…"}
                  </small>
                  <button
                    className="icon-btn sm"
                    aria-label="Refresh directory"
                    disabled={!result}
                    onClick={() => reload((x) => x + 1)}
                  >
                    <RefreshCw size={15} />
                  </button>
                </>
              )}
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
        {entries.map((k) => (
          <DirRow key={ownerKey(k)} k={k} wallet={wallet} saved={saved.has(ownerKey(k))} toggle={() => edit("toggle", k)} />
        ))}
        {!entries.length && lookup && (
          <a href={vaultRoute(lookup)} className="dir-row dir-new">
            <Search size={18} aria-hidden />
            <span>
              <strong>Open {lookup.symbol} by {short(lookup.creator)}</strong>
              <small>Opening checks the registry and code first.</small>
            </span>
            <ArrowRight size={16} aria-hidden />
          </a>
        )}
        {((!query && (tab === "Latest" || tab === "Mine") && entries.every((k) => k.vault === example.vault)) || (query && !entries.length && !lookup)) && (
          <a href={builderRoute} className="dir-row dir-new">
            <Plus size={18} aria-hidden />
            <span>
              <strong>Launch your own index</strong>
              <small>Pick stocks and weights, then fund it in one transaction.</small>
            </span>
            <ArrowRight size={16} aria-hidden />
          </a>
        )}
        {!entries.length && !query && (
          <p role="status">
            {tab === "Saved"
              ? "Open a verified vault and tap Save to keep it here."
              : tab === "Recent"
                ? "Your last 12 verified vaults will appear here."
                : "No launches found in this list."}
          </p>
        )}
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
      <div className="o7-split dir-tools-row">
        <span>
          <ShieldCheck size={17} /> Registry &amp; code checked
        </span>
        <div>
          <button className="chip in" onClick={() => edit("toggle", item)} aria-pressed={saved}>
            <Star size={14} fill={saved ? "currentColor" : "none"} />
            {saved ? "Saved" : "Save"}
          </button>
          <button className="chip in" onClick={share}>
            {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
            <span role="status">{copied ? "Copied" : "Copy link"}</span>
          </button>
          <a className="chip in" href={registryRoute}>
            Vault directory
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
          className="o7-field dir-field"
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

type VaultProps = Pick<StudioProps, "market" | "account" | "onboard"> & { entry: Identity | "invalid"; receipt?: string };
export function VerifiedVault({ entry, market, account, onboard, receipt }: VaultProps) {
  const [item, show] = useState<VaultKey>();
  const [problem, fail] = useState("");
  const [seq, reload] = useState(0);
  const creator = entry === "invalid" ? "" : entry.creator;
  const symbol = entry === "invalid" ? "" : entry.symbol;
  // While the factory waits for its update, no check can pass: the page says when it can, and asks nothing.
  const behind = factoryBehind && !!creator && !!symbol;
  useEffect(() => {
    if (!creator || !symbol || behind) return;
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
  }, [creator, symbol, seq, behind]);
  // The record's own plan, labelled as such, so a failed check still shows what the vault holds.
  const recordedPlan = entry !== "invalid" && entry.creator === example.creator && entry.symbol === example.symbol;
  const now = Date.now() / 1000;
  const opens = market && market.nav.state !== 0 ? reopening(market.nav.next_open, now) : null;
  if (!item)
    return (
      <div className="o7-factory">
      <StudioHead title={symbol || "Vault"} sub="Index vault on testnet" />
      <section className="card o7-directory dir-check">
        {receipt && (
          <a href={txUrl(receipt)} target="_blank" rel="noreferrer">
            Created · View transaction
          </a>
        )}
        {entry === "invalid" ? (
          <p className="down" role="alert">
            Invalid vault link. Check the public creator address and ticker.
          </p>
        ) : behind ? (
          <p className="dir-later" role="status">
            <Clock3 size={16} aria-hidden />
            <span>
              {symbol} verifies after the factory update at market open.
              {/* the second line keeps its room while the market read arrives (or never does) */}
              <small>{opens ? "Opens " + opens : "\u00a0"}</small>
            </span>
          </p>
        ) : problem ? (
          <p className="down" role="alert" title={problem}>
            <AlertTriangle size={16} aria-hidden />
            {"Unable to verify " + symbol + ". " + problem}
          </p>
        ) : (
          <p role="status">
            <LoaderCircle size={16} className="spin-ico" /> Checking registry, code and policy for {symbol}…
          </p>
        )}
        <div className="dir-check-act">
          {problem && (
            <button className="chip in" onClick={() => reload((x) => x + 1)}>
              <RefreshCw size={14} /> Retry verification
            </button>
          )}
          <a className="chip in" href={registryRoute}>Vault directory</a>
        </div>
        {recordedPlan && (
          <dl className="dir-recorded">
            <dt>Recorded plan · not verified</dt>
            <dd>
              {plan.components.map((k, i) => k + " " + plan.weights_bps[i] / 100 + "%").join(" · ")}
              <span className="weight-bar" aria-hidden>
                {plan.components.map((k, i) => <i key={k} style={{ background: BRAND[k], width: plan.weights_bps[i] / 100 + "%" }} />)}
              </span>
            </dd>
            <dt>Creator</dt>
            <dd title={example.creator}><code>{short(example.creator)}</code><CopyAddr text={example.creator} label="Copy creator address" /></dd>
            <dt>Vault</dt>
            <dd title={example.vault}><code>{short(example.vault)}</code><CopyAddr text={example.vault} label="Copy vault address" /></dd>
          </dl>
        )}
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
