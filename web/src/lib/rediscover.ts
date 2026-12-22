import { callApi } from "./api";

// pm-api rediscover runs pm-resolve, which starts no new product after its time budget and returns the rest
// as remaining. This keeps calling with those ids until none are left (or a few rounds, to stay bounded).
const MAX_ROUNDS = 6;

interface RediscoverRound {
  results: { would_add: unknown[]; would_propose: unknown[]; error?: string }[];
  remaining: string[];
}

export interface RediscoverSummary {
  added: number;
  proposed: number;
  failed: number;
  complete: boolean;
}

// Searches new shops for one product, or for all products when productId is null.
export async function runRediscover(
  productId: string | null,
  onProgress: (text: string) => void,
): Promise<RediscoverSummary> {
  let added = 0;
  let proposed = 0;
  let failed = 0;
  let body: Record<string, unknown> = productId ? { action: "rediscover", product_id: productId } : { action: "rediscover" };
  let remaining: string[] = [];
  let rounds = 0;
  do {
    rounds++;
    onProgress(rounds === 1 ? "Ricerca di nuovi negozi in corso..." : `Ricerca in corso: ancora ${remaining.length} prodotti`);
    const r = await callApi<RediscoverRound>(body);
    for (const x of r.results) {
      if (x.error) failed++;
      added += x.would_add.length;
      proposed += x.would_propose.length;
    }
    remaining = r.remaining;
    body = { action: "rediscover", product_ids: remaining };
  } while (remaining.length > 0 && rounds < MAX_ROUNDS);
  return { added, proposed, failed, complete: remaining.length === 0 };
}

// Short Italian line for a finished search.
export function rediscoverText(s: RediscoverSummary): string {
  const parts: string[] = [];
  if (s.added > 0) parts.push(`aggiunti ${s.added} negozi`);
  if (s.proposed > 0) parts.push(`${s.proposed} proposte da confermare`);
  if (parts.length === 0 && s.failed === 0) return "Nessun nuovo negozio trovato.";
  let text = `Ricerca completata: ${parts.join(", ") || "nessuna novità"}.`;
  if (s.failed > 0) text += ` ${s.failed} prodotti non riusciti.`;
  if (!s.complete) text += " Alcuni prodotti restano: premi di nuovo per continuare.";
  return text;
}
