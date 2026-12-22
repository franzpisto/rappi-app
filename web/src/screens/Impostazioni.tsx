import { useEffect, useState } from "react";
import { callApi, type ApiFailure } from "../lib/api";
import { INTERVAL_OPTIONS } from "../lib/format";
import { SETTINGS_TABS, type SettingsTab } from "../lib/router";
import { Notice } from "../components/Notice";
import { Shops } from "./Shops";
import { Status } from "./Status";

// Global check frequency. The server applies it to every shop.
function GeneralSettings() {
  const [interval, setIntervalMinutes] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    callApi<{ check_interval_minutes: number }>({ action: "get_settings" })
      .then((r) => setIntervalMinutes(r.check_interval_minutes))
      .catch((e: ApiFailure) => setError(e.message));
  }, []);

  async function save(minutes: number) {
    setNote(null);
    setError(null);
    try {
      const r = await callApi<{ check_interval_minutes: number }>({
        action: "set_check_interval",
        check_interval_minutes: minutes,
      });
      setIntervalMinutes(r.check_interval_minutes);
      setNote("Frequenza aggiornata per tutti i negozi.");
    } catch (e) {
      setError((e as ApiFailure).message);
    }
  }

  return (
    <div className="card">
      <h2 className="section-title">Controlli</h2>
      {note ? <Notice kind="success">{note}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {interval === null && !error ? (
        <p className="muted" aria-live="polite">Caricamento in corso...</p>
      ) : interval !== null ? (
        <label className="field settings-field">
          <span>Frequenza dei controlli automatici</span>
          <select value={interval} onChange={(e) => void save(Number(e.target.value))}>
            {INTERVAL_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <p className="muted small">Vale per tutti i negozi, anche per quelli aggiunti dopo.</p>
    </div>
  );
}

export function Impostazioni({ tab }: { tab: SettingsTab }) {
  return (
    <section aria-labelledby="settings-title">
      <h1 id="settings-title" className="screen-title">
        Impostazioni
      </h1>
      <nav aria-label="Sezioni delle impostazioni" className="settings-tabs">
        {SETTINGS_TABS.map((t) => (
          <a key={t.id} href={`#/impostazioni/${t.id}`} aria-current={tab === t.id ? "page" : undefined}>
            {t.label}
          </a>
        ))}
      </nav>
      {tab === "generale" ? <GeneralSettings /> : null}
      {tab === "negozi" ? <Shops /> : null}
      {tab === "stato" ? <Status /> : null}
    </section>
  );
}
