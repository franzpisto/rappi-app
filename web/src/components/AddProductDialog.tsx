import { useId, useState, type FormEvent } from "react";
import { callApi, type ApiFailure } from "../lib/api";
import { go } from "../lib/router";
import { PriceAmount } from "./PriceAmount";
import type { FollowResult, SearchCandidate, SearchResult, ShopKey } from "../lib/types";
import { Dialog } from "./Dialog";
import { Notice } from "./Notice";

const pickKey = (shop: ShopKey, index: number) => `${shop}:${index}`;

// Collapses spaces, the same cleaning the server applies to the name.
const cleanName = (s: string) => s.replace(/\s+/g, " ").trim();

export function AddProductDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} title="Aggiungi prodotto" onClose={onClose} wide>
      <AddProductForm onClose={onClose} />
    </Dialog>
  );
}

// Mounted only while the dialog is open, so every opening starts from an empty form.
function AddProductForm({ onClose }: { onClose: () => void }) {
  const [phase, setPhase] = useState<"input" | "searching" | "results">("input");
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search(e: FormEvent) {
    e.preventDefault();
    const q = cleanName(query);
    setError(null);
    setPhase("searching");
    try {
      const r = await callApi<SearchResult>({ action: "search", query: q });
      // Preselect the top candidate of each shop (lists are best first).
      const preselect = new Set<string>();
      for (const { key: shop } of r.shops) {
        if (r.sources[shop]?.length > 0) preselect.add(pickKey(shop, 0));
      }
      setResult(r);
      setSelected(preselect);
      setName(q);
      setPhase("results");
    } catch (err) {
      setError((err as ApiFailure).message);
      setPhase("input");
    }
  }

  function toggle(key: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function follow(e: FormEvent) {
    e.preventDefault();
    if (!result) return;
    const picks = [...selected].map((k) => {
      const [source, index] = k.split(":");
      return { source, index: Number(index) };
    });
    setBusy(true);
    setError(null);
    try {
      const r = await callApi<FollowResult>({
        action: "follow",
        resolution_id: result.resolution_id,
        picks,
        name: cleanName(name),
      });
      onClose();
      go(`/prodotto/${r.product_id}`);
    } catch (err) {
      setError((err as ApiFailure).message);
    } finally {
      setBusy(false);
    }
  }

  async function addByLink() {
    setBusy(true);
    setError(null);
    try {
      const r = await callApi<{ id: string }>({ action: "add_product", name: cleanName(name) });
      onClose();
      go(`/prodotto/${r.id}`);
    } catch (err) {
      setError((err as ApiFailure).message);
    } finally {
      setBusy(false);
    }
  }

  if (phase === "input" || phase === "searching") {
    const searching = phase === "searching";
    return (
      <form className="stack" onSubmit={search}>
        <label className="field">
          <span>Nome del prodotto con la variante</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="es. Mac mini M4 16GB 256GB"
            maxLength={120}
            autoFocus
            required
            disabled={searching}
          />
        </label>
        {searching ? (
          <p className="muted" aria-live="polite">
            Cerco nei negozi attivi…
          </p>
        ) : null}
        {error ? <Notice kind="error">{error}</Notice> : null}
        <div className="dialog-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Annulla
          </button>
          <button type="submit" className="btn btn-primary" disabled={searching || cleanName(query).length < 2}>
            {searching ? "Ricerca in corso..." : "Cerca"}
          </button>
        </div>
      </form>
    );
  }

  if (!result) return null;
  const totalFound = result.shops.reduce((n, s) => n + (result.sources[s.key]?.length ?? 0), 0);

  return (
    <form className="stack search-results" onSubmit={follow}>
      <p className="understood">
        <span className="muted">Ho capito:</span> {result.understood}
      </p>

      <label className="field">
        <span>Nome del prodotto</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required />
      </label>

      {result.shops.map(({ key: shop, label }) => (
        <ShopSection
          key={shop}
          shop={shop}
          label={label}
          list={result.sources[shop] ?? []}
          notes={result.notes}
          selected={selected}
          onToggle={toggle}
        />
      ))}

      {totalFound === 0 ? (
        <Notice kind="info">Non ho trovato questo prodotto. Puoi crearlo e aggiungere i negozi con il link della pagina.</Notice>
      ) : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <div className="dialog-actions">
        <button type="button" className="btn btn-quiet" onClick={() => setPhase("input")} disabled={busy}>
          Cambia ricerca
        </button>
        {totalFound === 0 ? (
          <button type="button" className="btn btn-primary" onClick={() => void addByLink()} disabled={busy || cleanName(name) === ""}>
            {busy ? "Creazione..." : "Aggiungi con un link"}
          </button>
        ) : (
          <button type="submit" className="btn btn-primary" disabled={busy || selected.size === 0 || cleanName(name) === ""}>
            {busy ? "Salvataggio..." : "Segui i selezionati"}
          </button>
        )}
      </div>
    </form>
  );
}

function ShopSection({
  shop,
  label,
  list,
  notes,
  selected,
  onToggle,
}: {
  shop: ShopKey;
  label: string;
  list: SearchCandidate[];
  notes: string[];
  selected: Set<string>;
  onToggle: (key: string) => void;
}) {
  const headingId = useId();
  // A note with the shop's prefix means the shop could not be searched at all.
  const unavailable = notes.some((n) => n.startsWith(`${shop}:`));

  return (
    <section className="shop-results" aria-labelledby={headingId}>
      <h3 id={headingId} className="shop-title">
        {label}
      </h3>
      {list.length === 0 ? (
        <p className="muted small">
          {unavailable ? "ricerca non disponibile, puoi aggiungere il link dopo" : "nessuna variante esatta trovata"}
        </p>
      ) : (
        <ul className="candidate-list">
          {list.map((c, i) => {
            const key = pickKey(shop, i);
            const inputId = `${headingId}-${i}`;
            const price =
              c.price !== null && c.currency !== null ? (
                <>
                  prezzo in ricerca:{" "}
                  <PriceAmount amount={c.price} currency={c.currency} chf={c.price_chf} eur={c.price_eur} />
                </>
              ) : (
                "prezzo non visibile"
              );
            return (
              <li key={key} className="candidate">
                <label className="candidate-pick" htmlFor={inputId}>
                  <input id={inputId} type="checkbox" checked={selected.has(key)} onChange={() => onToggle(key)} />
                  <span className="candidate-title">{c.title}</span>
                  {c.ean_match ? <span className="tag ean-tag">stesso codice EAN</span> : null}
                </label>
                <div className="candidate-meta">
                  <span className="small muted">{price}</span>
                  <a className="small candidate-link" href={c.url} target="_blank" rel="noopener noreferrer">
                    apri
                    <span className="sr-only"> {c.title}, su {label}, in una nuova scheda</span>
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
