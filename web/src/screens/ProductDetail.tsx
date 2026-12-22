import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { callApi, type ApiFailure } from "../lib/api";
import { go } from "../lib/router";
import { CONDITION_LABEL, availabilityLabel, sourceLabel } from "../lib/format";
import type { Alert, AlertKind, Condition, Currency, Proposal, ProductDetail as Detail, Tracker } from "../lib/types";
import { progressText, runRefresh } from "../lib/refresh";
import { rediscoverText, runRediscover } from "../lib/rediscover";
import { Dialog } from "../components/Dialog";
import { Notice } from "../components/Notice";
import { PriceAmount } from "../components/PriceAmount";
import { PriceChart, buildSeries } from "../components/PriceChart";
import { ProductImage } from "../components/ProductImage";

const RANGES = [7, 30, 90] as const;
const ALERT_KINDS: { kind: AlertKind; label: string; needsThreshold: boolean; unit: "currency" | "percent" | null }[] = [
  { kind: "below_target", label: "Sotto soglia", needsThreshold: true, unit: "currency" },
  { kind: "drop_pct", label: "Calo di almeno", needsThreshold: true, unit: "percent" },
  { kind: "new_low", label: "Nuovo minimo", needsThreshold: false, unit: null },
  { kind: "back_in_stock", label: "Tornato disponibile", needsThreshold: false, unit: null },
];

// New price of one shop: the original amount with its equivalent, plus availability. Without a price, a short muted note.
function NewPriceCell({ t }: { t: Tracker }) {
  if (t.last_status === null) return <span className="muted">in attesa del primo controllo</span>;
  if (t.last_status !== "ok") {
    return <span className="muted">{t.last_availability === "out_of_stock" ? "non disponibile" : "errore"}</span>;
  }
  if (t.last_price === null || t.last_currency === null) return <span className="muted">nessuna offerta nuova</span>;
  const a = availabilityLabel(t.last_availability);
  return (
    <>
      <PriceAmount amount={t.last_price} currency={t.last_currency} chf={t.last_price_chf} eur={t.last_price_eur} />
      {a ? <span className="muted"> · {a}</span> : null}
    </>
  );
}

// Used price of one shop, when its last check found one.
function usedOf(t: Tracker): { amount: number; currency: Currency; chf: number | null; eur: number | null } | null {
  if (t.last_status !== "ok" || t.last_used_price === null || t.last_used_currency === null) return null;
  return { amount: t.last_used_price, currency: t.last_used_currency, chf: t.last_used_price_chf, eur: t.last_used_price_eur };
}

// Shops cheapest first, compared in CHF. Shops without a new price in CHF go last, ordered by their used price.
function sortTrackers(list: Tracker[]): Tracker[] {
  const newChf = (t: Tracker) => (t.last_status === "ok" && t.last_price_chf !== null ? t.last_price_chf : null);
  const usedChf = (t: Tracker) => (t.last_status === "ok" && t.last_used_price_chf !== null ? t.last_used_price_chf : null);
  return [...list].sort((a, b) => {
    const na = newChf(a);
    const nb = newChf(b);
    if (na !== null && nb !== null) return na - nb;
    if (na !== null) return -1;
    if (nb !== null) return 1;
    const ua = usedChf(a);
    const ub = usedChf(b);
    if (ua !== null && ub !== null) return ua - ub;
    if (ua !== null) return -1;
    if (ub !== null) return 1;
    return 0;
  });
}

interface Props {
  id: string;
}

export function ProductDetailScreen({ id }: Props) {
  const [days, setDays] = useState<(typeof RANGES)[number]>(90);
  const [view, setView] = useState<Currency>("CHF");
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<null | { kind: "product" } | { kind: "tracker"; tracker: Tracker }>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const series = useMemo(() => buildSeries(data?.trackers ?? [], data?.points ?? []), [data]);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await callApi<Detail>({ action: "product", id, days }));
      const pending = await callApi<{ proposals: Proposal[] }>({ action: "list_proposals", product_id: id });
      setProposals(pending.proposals);
    } catch (e) {
      setError((e as ApiFailure).message);
    }
  }, [id, days]);

  useEffect(() => {
    void load();
  }, [load]);

  // Checks this product's trackers now, shows the progress, then reloads the prices and history.
  async function refreshPrices() {
    setRefreshing(true);
    setError(null);
    setProgress("Controllo in corso...");
    try {
      const last = await runRefresh(id, (p) => setProgress(progressText(p)));
      setProgress(progressText(last));
      await load();
    } catch (e) {
      setError((e as ApiFailure).message);
      setProgress(null);
    } finally {
      setRefreshing(false);
    }
  }

  // Looks for new shops for this product, then reloads the page (trackers and proposals).
  async function searchShops() {
    setSearching(true);
    setError(null);
    setNotice(null);
    try {
      const summary = await runRediscover(id, (text) => setProgress(text));
      setProgress(rediscoverText(summary));
      await load();
    } catch (e) {
      setError((e as ApiFailure).message);
      setProgress(null);
    } finally {
      setSearching(false);
    }
  }

  // Runs a write, shows its result, then reloads the screen data.
  async function act(fn: () => Promise<unknown>, done?: string) {
    setNotice(null);
    try {
      await fn();
      if (done) setNotice(done);
      await load();
    } catch (e) {
      setError((e as ApiFailure).message);
    }
  }

  if (error && !data) {
    return (
      <section>
        <BackLink />
        <Notice kind="error">{error}</Notice>
      </section>
    );
  }
  if (!data) return <p className="muted" aria-live="polite">Caricamento in corso...</p>;

  const { product, trackers, alerts, points } = data;

  return (
    <section aria-labelledby="detail-title" className="detail">
      <BackLink />
      <div className="toolbar">
        <div className="detail-title">
          <ProductImage src={product.image_url} name={product.name} size={120} />
          <div>
            <h1 id="detail-title" className="screen-title">
              {product.name}
            </h1>
            <p className="muted small">
              {product.target_price !== null && product.target_currency ? (
                <>
                  Obiettivo{" "}
                  <PriceAmount
                    amount={product.target_price}
                    currency={product.target_currency}
                    chf={product.target_price_chf}
                    eur={product.target_price_eur}
                  />
                </>
              ) : (
                "Nessun prezzo obiettivo"
              )}
            </p>
          </div>
        </div>
        <div className="toolbar-actions">
          <button className="btn btn-quiet" type="button" disabled={searching} onClick={() => void searchShops()}>
            {searching ? <span className="spinner" aria-hidden="true" /> : null}
            {searching ? " Ricerca in corso" : "Cerca nuovi negozi"}
          </button>
          <button className="btn btn-quiet" type="button" disabled={refreshing} onClick={() => void refreshPrices()}>
            {refreshing ? <span className="spinner" aria-hidden="true" /> : null}
            {refreshing ? " Aggiornamento in corso" : "Aggiorna prezzi"}
          </button>
          <button className="btn btn-quiet" type="button" onClick={() => setEditing(true)}>
            Modifica
          </button>
          <button className="btn btn-danger" type="button" onClick={() => setConfirm({ kind: "product" })}>
            Elimina
          </button>
        </div>
      </div>

      {error ? <Notice kind="error">{error}</Notice> : null}
      {notice ? <Notice kind="success">{notice}</Notice> : null}
      <p className="muted small" aria-live="polite">{progress ?? ""}</p>

      {proposals.length > 0 ? (
        <div className="card">
          <div className="card-head">
            <h2 className="section-title">Proposte</h2>
          </div>
          <ul className="shop-list">
            {proposals.map((pr) => (
              <li key={pr.id} className="shop-row">
                <div>
                  <strong>{sourceLabel(pr.shop, pr.url)}</strong>
                  {pr.title ? <div className="small">{pr.title}</div> : null}
                  <div className="small">
                    {pr.price !== null && pr.currency !== null ? (
                      <PriceAmount amount={pr.price} currency={pr.currency} chf={pr.price_chf} eur={pr.price_eur} />
                    ) : (
                      <span className="muted">prezzo non letto</span>
                    )}
                  </div>
                  {pr.reason ? <div className="muted small">{pr.reason}</div> : null}
                </div>
                <div className="toolbar-actions">
                  <a className="btn btn-quiet" href={pr.url} target="_blank" rel="noopener noreferrer">
                    Apri
                  </a>
                  <button
                    className="btn btn-quiet"
                    type="button"
                    onClick={() => void act(() => callApi({ action: "accept_proposal", id: pr.id }), "Negozio aggiunto.")}
                  >
                    Aggiungi
                  </button>
                  <button
                    className="btn btn-quiet"
                    type="button"
                    onClick={() => void act(() => callApi({ action: "dismiss_proposal", id: pr.id }), "Proposta ignorata.")}
                  >
                    Ignora
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="card">
        <div className="card-head">
          <h2 className="section-title">Andamento prezzi</h2>
          <div className="segmented" role="group" aria-label="Valuta del grafico">
            {(["CHF", "EUR"] as const).map((c) => (
              <button key={c} type="button" aria-pressed={view === c} onClick={() => setView(c)}>
                {c}
              </button>
            ))}
          </div>
          <div className="segmented" role="group" aria-label="Periodo">
            {RANGES.map((r) => (
              <button key={r} type="button" aria-pressed={days === r} onClick={() => setDays(r)}>
                {r} giorni
              </button>
            ))}
          </div>
        </div>
        {trackers.length === 0 ? (
          <p className="muted">Aggiungi almeno un negozio per vedere l'andamento.</p>
        ) : (
          <PriceChart trackers={trackers} points={points} series={series} view={view} />
        )}
      </div>

      <div className="card">
        <h2 className="section-title">Negozi</h2>
        {trackers.length === 0 ? (
          <p className="muted">Nessun negozio ancora. Incolla qui sotto il link della pagina prodotto.</p>
        ) : (
          <div className="table-scroll">
            <table className="sources">
              <thead>
                <tr>
                  <th scope="col">Negozio</th>
                  <th scope="col">Prezzo nuovo</th>
                  <th scope="col">Prezzo usato</th>
                  <th scope="col">Apri</th>
                  <th scope="col">Rimuovi</th>
                </tr>
              </thead>
              <tbody>
                {sortTrackers(trackers).map((t) => {
                  const label = sourceLabel(t.source, t.url);
                  const used = usedOf(t);
                  return (
                    <tr key={t.id}>
                      <th scope="row">{label}</th>
                      <td data-label="Prezzo nuovo">
                        <NewPriceCell t={t} />
                      </td>
                      <td data-label="Prezzo usato">
                        {used ? (
                          <PriceAmount amount={used.amount} currency={used.currency} chf={used.chf} eur={used.eur} />
                        ) : (
                          <span className="muted">–</span>
                        )}
                      </td>
                      <td>
                        <a
                          className="btn btn-quiet btn-small"
                          href={t.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Apri ${label} in una nuova scheda`}
                        >
                          Apri
                        </a>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-danger-quiet btn-small"
                          aria-label={`Rimuovi ${label}`}
                          onClick={() => setConfirm({ kind: "tracker", tracker: t })}
                        >
                          Rimuovi
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <AddTrackerForm productId={id} onAdded={() => { setNotice("Negozio aggiunto. Il primo controllo parte a breve."); void load(); }} />
      </div>

      <details className="card disclosure">
        <summary className="section-title">Avvisi</summary>
        <p className="muted small">Gli avvisi per prezzo nuovo e per prezzo usato sono separati.</p>
        {(["new", "used"] as Condition[]).map((cond) => (
          <div key={cond} className="alert-group">
            <h3 className="subsection-title">Prezzo {CONDITION_LABEL[cond]}</h3>
            {ALERT_KINDS.map((k) => (
              <AlertRow
                key={`${cond}-${k.kind}`}
                productId={id}
                condition={cond}
                spec={k}
                rule={alerts.find((a) => a.condition === cond && a.kind === k.kind)}
                currency={product.target_currency}
                onSaved={(msg) => {
                  setNotice(msg);
                  void load();
                }}
                onError={(msg) => setError(msg)}
              />
            ))}
          </div>
        ))}
      </details>

      <EditProductDialog
        open={editing}
        product={product}
        onClose={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          setNotice("Prodotto aggiornato.");
          void load();
        }}
      />

      <ConfirmDialog
        confirm={confirm}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          if (!confirm) return;
          setConfirm(null);
          if (confirm.kind === "product") {
            try {
              await callApi({ action: "delete_product", id });
              go("/");
            } catch (e) {
              setError((e as ApiFailure).message);
            }
          } else {
            await act(() => callApi({ action: "delete_tracker", id: confirm.tracker.id }), "Negozio rimosso.");
          }
        }}
      />
    </section>
  );
}

function BackLink() {
  return (
    <button type="button" className="btn btn-quiet back" onClick={() => go("/")}>
      ← Prodotti
    </button>
  );
}

function AddTrackerForm({ productId, onAdded }: { productId: string; onAdded: () => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await callApi({ action: "add_tracker", product_id: productId, url: url.trim() });
      setUrl("");
      onAdded();
    } catch (err) {
      setError((err as ApiFailure).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="add-source" onSubmit={submit}>
      <label className="field grow">
        <span>Aggiungi negozio: incolla il link della pagina</span>
        <input type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" required />
      </label>
      <button className="btn btn-primary" type="submit" disabled={busy || url.trim() === ""}>
        {busy ? "Aggiunta..." : "Aggiungi negozio"}
      </button>
      {error ? <Notice kind="error">{error}</Notice> : null}
    </form>
  );
}

function AlertRow({
  productId,
  condition,
  spec,
  rule,
  currency,
  onSaved,
  onError,
}: {
  productId: string;
  condition: Condition;
  spec: (typeof ALERT_KINDS)[number];
  rule: Alert | undefined;
  currency: Currency | null;
  onSaved: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [threshold, setThreshold] = useState(rule?.threshold != null ? String(rule.threshold) : "");
  const active = rule?.active ?? false;
  const blockedByCurrency = spec.kind === "below_target" && currency === null;

  async function save(nextActive: boolean, value?: string) {
    const body: Record<string, unknown> = { action: "set_alert", product_id: productId, kind: spec.kind, condition, active: nextActive };
    if (spec.needsThreshold) body.threshold = (value ?? threshold).replace(",", ".");
    try {
      await callApi(body);
      onSaved("Avviso salvato.");
    } catch (e) {
      onError((e as ApiFailure).message);
    }
  }

  const inputId = `thr-${condition}-${spec.kind}`;
  return (
    <div className="alert-row">
      <label className="check">
        <input
          type="checkbox"
          checked={active}
          disabled={blockedByCurrency}
          onChange={(e) => void save(e.target.checked)}
        />
        <span>{spec.label}</span>
      </label>
      {spec.needsThreshold ? (
        <form
          className="threshold"
          onSubmit={(e) => {
            e.preventDefault();
            void save(active, threshold);
          }}
        >
          <label htmlFor={inputId} className="sr-only">
            {spec.label} soglia {spec.unit === "percent" ? "in percento" : currency ?? ""}
          </label>
          <input
            id={inputId}
            inputMode="decimal"
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
            placeholder={spec.unit === "percent" ? "%" : currency ?? "soglia"}
            disabled={blockedByCurrency}
          />
          <span className="muted small">{spec.unit === "percent" ? "%" : currency ?? ""}</span>
          <button type="submit" className="btn btn-quiet btn-small" disabled={blockedByCurrency || threshold.trim() === ""}>
            Salva soglia
          </button>
        </form>
      ) : null}
      {blockedByCurrency ? <p className="muted small">Imposta prima il prezzo obiettivo con la sua valuta.</p> : null}
    </div>
  );
}

function EditProductDialog({
  open,
  product,
  onClose,
  onSaved,
}: {
  open: boolean;
  product: Detail["product"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(product.name);
  const [price, setPrice] = useState(product.target_price !== null ? String(product.target_price) : "");
  const [currency, setCurrency] = useState<Currency | "">(product.target_currency ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(product.name);
    setPrice(product.target_price !== null ? String(product.target_price) : "");
    setCurrency(product.target_currency ?? "");
    setError(null);
  }, [open, product]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await callApi({
        action: "update_product",
        id: product.id,
        name,
        target_price: price.trim() === "" ? null : price.replace(",", "."),
        target_currency: currency === "" ? null : currency,
      });
      onSaved();
    } catch (err) {
      setError((err as ApiFailure).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} title="Modifica prodotto" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <label className="field">
          <span>Nome</span>
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={200} />
        </label>
        <div className="row">
          <label className="field grow">
            <span>Prezzo obiettivo</span>
            <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="vuoto per nessuno" />
          </label>
          <label className="field">
            <span>Valuta</span>
            <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency | "")}>
              <option value="">nessuna</option>
              <option value="CHF">CHF</option>
              <option value="EUR">EUR</option>
            </select>
          </label>
        </div>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <div className="dialog-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Annulla
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || name.trim() === ""}>
            {busy ? "Salvataggio..." : "Salva"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ConfirmDialog({
  confirm,
  onCancel,
  onConfirm,
}: {
  confirm: null | { kind: "product" } | { kind: "tracker"; tracker: Tracker };
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}) {
  const isProduct = confirm?.kind === "product";
  const message = isProduct
    ? "Eliminare il prodotto? Vengono eliminati anche i negozi e tutto lo storico dei prezzi. L'operazione non si annulla."
    : confirm?.kind === "tracker"
      ? `Rimuovere ${sourceLabel(confirm.tracker.source, confirm.tracker.url)}? Lo storico di questo negozio viene eliminato.`
      : "";
  return (
    <Dialog open={confirm !== null} title={isProduct ? "Eliminare il prodotto?" : "Rimuovere il negozio?"} onClose={onCancel}>
      <div className="stack">
        <p>{message}</p>
        <div className="dialog-actions">
          <button type="button" className="btn btn-quiet" onClick={onCancel}>
            Annulla
          </button>
          <button type="button" className="btn btn-danger" onClick={() => void onConfirm()}>
            {isProduct ? "Elimina" : "Rimuovi"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
