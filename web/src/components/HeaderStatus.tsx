import { useCallback, useEffect, useState } from "react";
import { callApi } from "../lib/api";
import type { HealthInfo } from "../lib/types";

const POLL_MS = 60_000;
const LATE_MIN = 15; // the automatic check runs every 5 minutes
const DOWN_MIN = 60;

type Level = "green" | "amber" | "red";
interface View {
  level: Level;
  label: string;
}

// Pure classification of the header status, from the last automatic run and the time now (ms).
export function healthView(h: HealthInfo | null, failed: boolean, nowMs: number): View {
  if (failed) return { level: "red", label: "Stato non disponibile" };
  if (h === null) return { level: "amber", label: "Verifica in corso" };
  if (h.last_run === null) return { level: "red", label: "Nessun controllo registrato" };
  const lastEnd = h.last_run.finished_at ?? h.last_run.started_at;
  const ageMin = (nowMs - Date.parse(lastEnd)) / 60_000;
  if (ageMin > DOWN_MIN) return { level: "red", label: "Controllo fermo" };
  if (!h.last_run.ok) return { level: "amber", label: "Ultimo controllo non riuscito" };
  if (ageMin > LATE_MIN) return { level: "amber", label: "Controllo in ritardo" };
  return { level: "green", label: "Controlli regolari" };
}

// "HH:MM" in Europe/Zurich, or null.
function zurichHm(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("it-IT", {
    timeZone: "Europe/Zurich",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function HeaderStatus() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      setHealth(await callApi<HealthInfo>({ action: "health" }));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(id);
  }, [load]);

  const view = healthView(health, failed, Date.now());
  const hm = zurichHm(health?.last_checked_at ?? null);
  const updated = hm ? `Aggiornato alle ${hm}` : "Nessun controllo ancora";

  return (
    <a href="#/impostazioni/stato" className={`status-pill status-${view.level}`} aria-label={`${view.label}. ${updated}. Apri lo stato`}>
      <span className="status-dot" aria-hidden="true" />
      <span className="status-text">
        <span className="status-label">{view.label}</span>
        <span className="status-updated">{updated}</span>
      </span>
    </a>
  );
}
