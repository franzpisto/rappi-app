import { useCallback, useEffect, useState } from "react";
import { callApi, type ApiFailure } from "../lib/api";
import { formatDateTime, sourceLabel } from "../lib/format";
import type { StatusResponse, StatusTracker } from "../lib/types";
import { progressText, runRefresh } from "../lib/refresh";
import { Notice } from "../components/Notice";

// One row per shop. "bloccato" when every checked tracker of the shop failed with a block on its last check.
interface ShopRow {
  source: string;
  url: string;
  products: string[];
  checked: number;
  blocked: number;
  ok24: number;
  blocked24: number;
  error24: number;
}

function shopRows(trackers: StatusTracker[]): ShopRow[] {
  const bySource = new Map<string, ShopRow>();
  for (const t of trackers) {
    const row = bySource.get(t.source) ?? {
      source: t.source,
      url: t.url,
      products: [],
      checked: 0,
      blocked: 0,
      ok24: 0,
      blocked24: 0,
      error24: 0,
    };
    if (!row.products.includes(t.product_name)) row.products.push(t.product_name);
    if (t.last_status !== null) row.checked++;
    if (t.last_status === "blocked") row.blocked++;
    row.ok24 += t.last_24h.ok;
    row.blocked24 += t.last_24h.blocked;
    row.error24 += t.last_24h.error;
    bySource.set(t.source, row);
  }
  return [...bySource.values()];
}

function shopState(r: ShopRow): { text: string; cls: string } {
  if (r.checked === 0) return { text: "in attesa del primo controllo", cls: "muted" };
  if (r.blocked === r.checked) return { text: "bloccato", cls: "bad-text" };
  if (r.ok24 === 0 && r.error24 + r.blocked24 > 0) return { text: "errore", cls: "bad-text" };
  return { text: "ok", cls: "ok-text" };
}

export function Status() {
  const [data, setData] = useState<StatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await callApi<StatusResponse>({ action: "status" }));
    } catch (e) {
      setError((e as ApiFailure).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Checks every active tracker now, shows the progress, then reloads the shop table.
  async function refreshAll() {
    setRefreshing(true);
    setError(null);
    setProgress("Controllo in corso...");
    try {
      const last = await runRefresh(null, (p) => setProgress(progressText(p)));
      setProgress(progressText(last));
      await load();
    } catch (e) {
      setError((e as ApiFailure).message);
      setProgress(null);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section aria-labelledby="status-title">
      <div className="toolbar">
        <h2 id="status-title" className="section-title">
          Stato
        </h2>
        <button className="btn btn-quiet" type="button" disabled={refreshing} onClick={() => void refreshAll()}>
          {refreshing ? <span className="spinner" aria-hidden="true" /> : null}
          {refreshing ? " Aggiornamento in corso" : "Aggiorna"}
        </button>
      </div>
      <p className="muted small" aria-live="polite">{progress ?? ""}</p>

      {error ? <Notice kind="error">{error}</Notice> : null}
      {!error && data === null ? <p className="muted" aria-live="polite">Caricamento in corso...</p> : null}

      {data ? (
        <>
          <div className="card">
            <h2 className="section-title">Ultimo controllo automatico</h2>
            {data.last_run ? (
              <p>
                {formatDateTime(data.last_run.started_at)} ·{" "}
                <span className={data.last_run.ok ? "ok-text" : "bad-text"}>
                  {data.last_run.ok ? "riuscito" : "non riuscito"}
                </span>
              </p>
            ) : (
              <p className="muted">Nessuna esecuzione registrata.</p>
            )}
          </div>

          <div className="card">
            <h2 className="section-title">Negozi</h2>
            {data.trackers.length === 0 ? (
              <p className="muted">Nessun negozio monitorato.</p>
            ) : (
              <ul className="health-list">
                {shopRows(data.trackers).map((r) => {
                  const st = shopState(r);
                  return (
                    <li key={r.source} className="health-item">
                      <div className="health-head">
                        <strong>{sourceLabel(r.source, r.url)}</strong>
                        <span className="muted small">{r.products.length} {r.products.length === 1 ? "prodotto" : "prodotti"}</span>
                      </div>
                      <p className="small">
                        Stato: <span className={st.cls}>{st.text}</span>
                      </p>
                      <p className="small muted">
                        Ultime 24 ore: {r.ok24} ok, {r.blocked24} bloccati, {r.error24} errori
                      </p>
                      <p className="small muted">{r.products.join(", ")}</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
