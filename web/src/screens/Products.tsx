import { useCallback, useEffect, useState } from "react";
import { callApi, type ApiFailure } from "../lib/api";
import { sourceLabel } from "../lib/format";
import type { Best, FxInfo, ProductSummary, RefreshProgress } from "../lib/types";
import { progressText, runRefresh } from "../lib/refresh";
import { AddProductDialog } from "../components/AddProductDialog";
import { Notice } from "../components/Notice";
import { PriceAmount } from "../components/PriceAmount";
import { ProductImage } from "../components/ProductImage";
import { Sparkline } from "../components/Sparkline";

function bestLabel(b: Best, p: ProductSummary): string {
  const t = p.trackers.find((x) => x.id === b.tracker_id);
  return t ? sourceLabel(t.source, t.url) : "";
}

// Best offer in CHF with its EUR equivalent. Without a rate, the original amount alone.
function BestPrice({ b }: { b: Best }) {
  if (b.price_chf !== null) return <PriceAmount amount={b.price_chf} currency="CHF" chf={b.price_chf} eur={b.price_eur} />;
  return <PriceAmount amount={b.price} currency={b.currency} chf={null} eur={null} />;
}

// True when the best new offer is at or below the target, compared in the target's currency.
function targetReached(p: ProductSummary): boolean {
  if (p.target_price === null || p.target_currency === null || p.best_new === null) return false;
  const best = p.target_currency === "CHF" ? p.best_new.price_chf : p.best_new.price_eur;
  return best !== null && best <= p.target_price;
}

// Best price in CHF per day, oldest first, for the sparkline.
function dailyBestChf(rows: ProductSummary["spark_new"]): number[] {
  const byDay = new Map<string, number>();
  for (const r of rows) {
    if (r.price_chf === null) continue;
    const prev = byDay.get(r.day);
    if (prev === undefined || r.price_chf < prev) byDay.set(r.day, r.price_chf);
  }
  return [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v);
}

// One product as a tile: photo, name, best new price, its shop, used price and a sparkline. The whole tile is a link.
function ProductTile({ p, pending }: { p: ProductSummary; pending: number }) {
  const spark = dailyBestChf(p.spark_new);
  const badge = pending > 0 ? `${pending} ${pending === 1 ? "proposta" : "proposte"}` : targetReached(p) ? "obiettivo raggiunto" : null;

  return (
    <li className="tile-item">
      <a className="card product-tile" href={`#/prodotto/${p.id}`}>
        <div className="tile-media">
          <ProductImage src={p.image_url} name={p.name} />
        </div>
        <div className="tile-body">
          {badge ? <span className="tile-badge">{badge}</span> : null}
          <h2 className="product-name tile-name">{p.name}</h2>
          {p.best_new !== null ? (
            <>
              <p className="price-line">
                <span className="price-best">
                  <BestPrice b={p.best_new} />
                </span>
              </p>
              <p className="muted small tile-shop">{bestLabel(p.best_new, p)}</p>
            </>
          ) : (
            <p className="muted small">{p.trackers.length === 0 ? "nessun negozio aggiunto" : "nessuna offerta nuova"}</p>
          )}
          {p.best_used !== null ? (
            <p className="muted small">
              usato da <BestPrice b={p.best_used} />
            </p>
          ) : null}
          {spark.length > 1 ? (
            <div className="tile-spark">
              <Sparkline values={spark} label={`Andamento del prezzo migliore di ${p.name} negli ultimi 30 giorni, in CHF`} />
            </div>
          ) : null}
        </div>
      </a>
    </li>
  );
}

// ECB rate line for the footer: "Cambio BCE del 17/11/2026: 1 € = 0,9233 CHF".
function RateLine({ fx }: { fx: FxInfo | null }) {
  if (fx === null) {
    return <p className="muted small">Cambio BCE non disponibile: i prezzi restano nella valuta originale.</p>;
  }
  const [y, m, d] = fx.date.split("-");
  return (
    <p className="muted small">
      Cambio BCE del {d}/{m}/{y}: 1 € = {fx.rate.toFixed(4).replace(".", ",")} CHF
    </p>
  );
}

export function Products() {
  const [products, setProducts] = useState<ProductSummary[] | null>(null);
  const [fx, setFx] = useState<FxInfo | null>(null);
  const [error, setError] = useState<ApiFailure | null>(null);
  const [adding, setAdding] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  // Pending rediscovery proposals per product, for the tile badge. Missing entries count as zero.
  const [pendingByProduct, setPendingByProduct] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await callApi<{ products: ProductSummary[]; fx: FxInfo | null }>({ action: "list" });
      setProducts(r.products);
      setFx(r.fx);
    } catch (e) {
      setError(e as ApiFailure);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // One lookup per product for its pending proposals. A failed lookup just shows no badge.
  useEffect(() => {
    if (products === null || products.length === 0) return;
    let cancelled = false;
    void Promise.allSettled(
      products.map((p) =>
        callApi<{ proposals: unknown[] }>({ action: "list_proposals", product_id: p.id }).then((r) => [p.id, r.proposals.length] as const),
      ),
    ).then((results) => {
      if (cancelled) return;
      const next: Record<string, number> = {};
      for (const r of results) if (r.status === "fulfilled") next[r.value[0]] = r.value[1];
      setPendingByProduct(next);
    });
    return () => {
      cancelled = true;
    };
  }, [products]);

  // Refreshes all products, then reloads the list with the new prices.
  async function refreshAll() {
    setRefreshing(true);
    setProgress("Controllo in corso...");
    setError(null);
    try {
      const last: RefreshProgress = await runRefresh(null, (p) => setProgress(progressText(p)));
      setProgress(progressText(last));
      await load();
    } catch (e) {
      setError(e as ApiFailure);
      setProgress(null);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section aria-labelledby="products-title">
      <div className="toolbar">
        <h1 id="products-title" className="screen-title">
          Prodotti
        </h1>
        <div className="toolbar-actions">
          <button className="btn btn-quiet" type="button" disabled={refreshing} onClick={() => void refreshAll()}>
            {refreshing ? <span className="spinner" aria-hidden="true" /> : null}
            {refreshing ? " Aggiornamento in corso" : "Aggiorna"}
          </button>
          <button className="btn btn-primary" type="button" onClick={() => setAdding(true)}>
            Aggiungi prodotto
          </button>
        </div>
      </div>

      {error ? <Notice kind="error">{error.message}</Notice> : null}
      <p className="muted small" aria-live="polite">{progress ?? ""}</p>
      {!error && products === null ? <p className="muted" aria-live="polite">Caricamento in corso...</p> : null}
      {products && products.length === 0 ? (
        <div className="card empty">
          <p>Nessun prodotto monitorato.</p>
          <p className="muted small">Aggiungi un prodotto, poi incolla il link della pagina di ogni negozio.</p>
        </div>
      ) : null}
      {products && products.length > 0 ? (
        <ul className="product-grid">
          {products.map((p) => (
            <ProductTile key={p.id} p={p} pending={pendingByProduct[p.id] ?? 0} />
          ))}
        </ul>
      ) : null}

      {products !== null ? <RateLine fx={fx} /> : null}

      <AddProductDialog open={adding} onClose={() => setAdding(false)} />
    </section>
  );
}
