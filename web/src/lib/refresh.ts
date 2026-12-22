import { callApi } from "./api";
import type { HealthInfo, RefreshProgress } from "./types";

const POLL_MS = 2000;
const MAX_ROUNDS = 4; // pm-check checks one tracker per shop domain per call; repeated calls reach the rest
const TIMEOUT_MS = 240_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Refreshes the active trackers of one product, or of all products when productId is null.
// "since" is the server time read just before the refresh, so progress compares server clocks only.
// Resolves with the last progress reading; onProgress is called on every poll.
export async function runRefresh(
  productId: string | null,
  onProgress: (p: RefreshProgress) => void,
): Promise<RefreshProgress> {
  const scope = productId ? { product_id: productId } : {};
  const health = await callApi<HealthInfo>({ action: "health" });
  const since = health.now;

  let rounds = 0;
  let running = false;
  const kick = () => {
    rounds++;
    running = true;
    callApi({ action: "refresh", ...scope })
      .catch(() => null) // a failed batch shows up as pending trackers, not as a crash
      .finally(() => {
        running = false;
      });
  };
  kick();

  const started = Date.now();
  let progress: RefreshProgress = { total: 0, done: 0, pending: 0, failed: 0 };
  while (Date.now() - started < TIMEOUT_MS) {
    await sleep(POLL_MS);
    progress = await callApi<RefreshProgress>({ action: "refresh_progress", since, ...scope });
    onProgress(progress);
    if (progress.pending === 0) break;
    if (!running && rounds < MAX_ROUNDS) kick();
    else if (!running) break;
  }
  return progress;
}

// Short Italian line for a progress reading, e.g. "Controllo in corso: 3 di 5".
export function progressText(p: RefreshProgress): string {
  if (p.total === 0) return "Nessun negozio da controllare.";
  if (p.pending > 0) return `Controllo in corso: ${p.done} di ${p.total}`;
  if (p.failed > 0) return `Controllo completato: ${p.failed} non riusciti su ${p.total}.`;
  return `Controllo completato: ${p.total} negozi aggiornati.`;
}
