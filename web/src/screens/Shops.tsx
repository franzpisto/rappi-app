import { useCallback, useEffect, useState, type FormEvent } from "react";
import { callApi, type ApiFailure } from "../lib/api";
import { formatDateTime } from "../lib/format";
import type { ShopCheck, ShopInfo, ShopsResponse } from "../lib/types";
import { Notice } from "../components/Notice";
import { rediscoverText, runRediscover } from "../lib/rediscover";

const COUNTRY_LABEL: Record<string, string> = { CH: "Svizzera", IT: "Italia", DE: "Germania" };
const STEP_MARK: Record<string, string> = { ok: "✓", fail: "✗", skipped: "–" };
// The internal fallback shop is not a real store: it is searched, but not shown.
const HIDDEN_SHOP = "generic";

function chipFor(s: ShopInfo): { text: string; cls: string } {
  if (s.last_search_status === "funziona") return { text: "funziona", cls: "chip-ok" };
  if (s.last_search_status === "bloccato") return { text: "bloccato", cls: "chip-bad" };
  if (s.last_search_status === "nessun risultato leggibile") return { text: "nessun risultato leggibile", cls: "chip-bad" };
  return { text: "non verificato", cls: "chip-none" };
}

function subLine(s: ShopInfo): string {
  const parts = [s.host ?? "-"];
  if (s.country) parts.push(COUNTRY_LABEL[s.country] ?? s.country);
  if (s.currency) parts.push(s.currency);
  parts.push(s.trackers === 1 ? "1 prodotto seguito" : `${s.trackers} prodotti seguiti`);
  return parts.join(" · ");
}

function withScheme(address: string): string {
  const s = address.trim();
  return s.includes("://") ? s : `https://${s}`;
}

// The four checks of a custom shop, each with ✓, ✗ or – and the plain-Italian reason.
function ChecksList({ check }: { check: ShopCheck }) {
  return (
    <div className="shop-checks">
      <ol className="shop-steps">
        {check.steps.map((st) => (
          <li key={st.step} className={`shop-step shop-step-${st.status}`}>
            <span aria-hidden="true">{STEP_MARK[st.status] ?? "–"}</span> <strong>{st.name}:</strong> {st.message}
          </li>
        ))}
      </ol>
      {check.enabled ? null : <p className="muted small">{check.notes}</p>}
    </div>
  );
}

export function Shops() {
  const [shops, setShops] = useState<ShopInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, ShopCheck>>({});
  const [addCheck, setAddCheck] = useState<ShopCheck | null>(null);
  const [url, setUrl] = useState("");
  const [example, setExample] = useState("");
  const [country, setCountry] = useState("");
  const [adding, setAdding] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchText, setSearchText] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await callApi<ShopsResponse>({ action: "list_shops" });
      setShops(data.shops.filter((s) => s.key !== HIDDEN_SHOP));
      setError(null);
    } catch (e) {
      setError((e as ApiFailure).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggle(s: ShopInfo, enabled: boolean) {
    setBusyKey(s.key);
    setNotice(null);
    try {
      await callApi({ action: "set_shop_enabled", key: s.key, enabled });
      await load();
    } catch (e) {
      setError((e as ApiFailure).message);
    } finally {
      setBusyKey(null);
    }
  }

  async function remove(s: ShopInfo) {
    if (!window.confirm(`Eliminare il negozio ${s.label}?`)) return;
    setBusyKey(s.key);
    setNotice(null);
    try {
      await callApi({ action: "delete_shop", key: s.key });
      setNotice(`${s.label} eliminato.`);
      await load();
    } catch (e) {
      setError((e as ApiFailure).message);
    } finally {
      setBusyKey(null);
    }
  }

  async function retest(s: ShopInfo) {
    setBusyKey(s.key);
    setNotice(null);
    setError(null);
    try {
      const res = await callApi<ShopCheck>({ action: "retest_shop", key: s.key });
      setChecks((prev) => ({ ...prev, [s.key]: res }));
      setNotice(res.enabled ? `${s.label} verificato: attivo.` : `${s.label} non è ancora attivo.`);
      await load();
    } catch (e) {
      setError((e as ApiFailure).message);
    } finally {
      setBusyKey(null);
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    setAdding(true);
    setNotice(null);
    setError(null);
    setAddCheck(null);
    try {
      const res = await callApi<ShopCheck>({
        action: "add_shop",
        url: withScheme(url),
        ...(example.trim() ? { example_search_url: withScheme(example) } : {}),
        ...(country ? { country } : {}),
      });
      setChecks((prev) => ({ ...prev, [res.key]: res }));
      setAddCheck(res);
      setUrl("");
      setExample("");
      setNotice(res.enabled
        ? `${res.host} aggiunto e attivo.`
        : `${res.host} aggiunto. Resta disattivato finché la verifica non passa.`);
      await load();
    } catch (err) {
      setError((err as ApiFailure).message);
    } finally {
      setAdding(false);
    }
  }

  return (
    <section aria-labelledby="shops-title">
      <div className="toolbar">
        <div>
          <h2 id="shops-title" className="section-title">Negozi</h2>
          <p className="muted small">I negozi attivi sono quelli in cui rappi cerca i prodotti.</p>
        </div>
        <div className="toolbar-actions">
          <button
            className="btn btn-quiet"
            type="button"
            disabled={searching}
            onClick={async () => {
              setSearching(true);
              setError(null);
              setSearchText("Ricerca di nuovi negozi in corso...");
              try {
                const summary = await runRediscover(null, (text) => setSearchText(text));
                setSearchText(rediscoverText(summary));
              } catch (e) {
                setError((e as ApiFailure).message);
                setSearchText(null);
              } finally {
                setSearching(false);
              }
            }}
          >
            {searching ? <span className="spinner" aria-hidden="true" /> : null}
            {searching ? " Ricerca in corso" : "Cerca nuovi negozi"}
          </button>
        </div>
      </div>
      {searchText ? <p className="muted small" aria-live="polite">{searchText}</p> : null}

      {error ? <Notice kind="error">{error}</Notice> : null}
      {notice ? <Notice kind="success">{notice}</Notice> : null}

      {shops === null && !error ? <p className="muted">Caricamento in corso...</p> : null}

      {shops ? (
        <ul className="card settings-card shop-list" aria-label="Elenco dei negozi">
          {shops.map((s) => {
            const chip = chipFor(s);
            const check = checks[s.key];
            const busy = busyKey === s.key;
            return (
              <li key={s.key} className="settings-row">
                <div className="settings-row-head">
                  <div className="settings-row-main">
                    <span className="settings-label">{s.label}</span>
                    <span className="settings-sub muted small">{subLine(s)}</span>
                  </div>
                  <div className="settings-row-end">
                    <span
                      className={`chip ${chip.cls}`}
                      title={s.last_search_at ? `Ultima ricerca: ${formatDateTime(s.last_search_at)}` : "Nessuna ricerca ancora"}
                    >
                      {chip.text}
                    </span>
                    {s.kind === "custom" ? (
                      <span className="shop-actions">
                        <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => void retest(s)}>
                          {busy ? "Verifica in corso..." : "Riprova"}
                        </button>
                        <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => void remove(s)}>
                          Elimina
                        </button>
                      </span>
                    ) : null}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={s.enabled}
                      aria-label={s.label}
                      className={`switch${s.enabled ? " switch-on" : ""}`}
                      disabled={busy}
                      onClick={() => void toggle(s, !s.enabled)}
                    >
                      <span className="switch-knob" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {check ? <ChecksList check={check} /> : null}
                {!check && s.kind === "custom" && !s.enabled && s.notes ? (
                  <p className="muted small shop-note">{s.notes}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className="card shop-add-card">
        <h3 className="subsection-title">Aggiungi negozio</h3>
        <form className="shop-add" onSubmit={(e) => void add(e)}>
          <label>
            Indirizzo del negozio
            <input
              type="text"
              value={url}
              placeholder="https://www.esempio.ch"
              onChange={(e) => setUrl(e.target.value)}
              required
            />
          </label>
          <label>
            Indirizzo di una ricerca d'esempio (facoltativo)
            <input
              type="text"
              value={example}
              placeholder="https://www.esempio.ch/search?q=iphone"
              onChange={(e) => setExample(e.target.value)}
            />
          </label>
          <p className="muted small">
            Cerca «iphone» sul sito e incolla qui l'indirizzo della pagina dei risultati. Serve se il sito non si lascia
            cercare in modo automatico dalla home page.
          </p>
          <label>
            Paese
            <select value={country} onChange={(e) => setCountry(e.target.value)}>
              <option value="">Automatico (dal dominio .ch, .it, .de)</option>
              <option value="CH">Svizzera (CHF)</option>
              <option value="IT">Italia (EUR)</option>
              <option value="DE">Germania (EUR)</option>
            </select>
          </label>
          <button type="submit" className="btn btn-primary shop-add-submit" disabled={adding || url.trim() === ""}>
            {adding ? "Verifica in corso..." : "Aggiungi e verifica"}
          </button>
          {adding ? <p className="muted small">La verifica richiede fino a un minuto.</p> : null}
        </form>
        {addCheck ? <ChecksList check={addCheck} /> : null}
      </div>
    </section>
  );
}
