import { supabase } from "./supabase";

// Human messages for the error codes returned by pm-api.
const MESSAGES: Record<string, string> = {
  unauthorized: "La sessione è scaduta. Accedi di nuovo.",
  forbidden: "Questo accesso non è abilitato.",
  not_found: "Elemento non trovato. Forse è stato già eliminato.",
  duplicate: "Questo link è già monitorato.",
  tracker_paused: "Il controllo è in pausa. Riprendilo per controllare subito.",
  owner_exists: "Il proprietario è già configurato.",
  search_failed: "Ricerca non riuscita, riprova tra poco.",
  network: "Connessione non riuscita. Riprova.",
  duplicate_shop: "Questo negozio è già presente.",
  builtin_shop: "I negozi predefiniti non si possono eliminare.",
  shop_in_use: "Il negozio ha ancora dei prodotti monitorati: eliminali prima.",
};

const FIELD_LABEL: Record<string, string> = {
  name: "il nome",
  query: "la ricerca",
  picks: "la scelta",
  target_price: "il prezzo obiettivo",
  target_currency: "la valuta",
  url: "il link",
  threshold: "la soglia",
  interval_minutes: "l'intervallo",
  kind: "il tipo di avviso",
  condition: "il tipo di prezzo",
  days: "il periodo",
};

export class ApiFailure extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export async function callApi<T>(body: Record<string, unknown>): Promise<T> {
  let res;
  try {
    res = await supabase.functions.invoke("pm-api", { body });
  } catch {
    throw new ApiFailure("network", MESSAGES.network);
  }
  if (!res.error) return res.data as T;

  let code = "internal";
  let field: string | undefined;
  const ctx = (res.error as { context?: Response }).context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const j = (await ctx.json()) as { error?: string; field?: string };
      if (j?.error) code = j.error;
      field = j?.field;
    } catch {
      code = res.error.name === "FunctionsFetchError" ? "network" : "internal";
    }
  } else if (res.error.name === "FunctionsFetchError") {
    code = "network";
  }
  if (code === "invalid_input") {
    const label = field ? FIELD_LABEL[field] ?? "un campo" : "un campo";
    throw new ApiFailure(code, `Controlla ${label}.`);
  }
  if (code === "unauthorized") await supabase.auth.signOut();
  if (code === "duplicate" && body.action === "add_shop") code = "duplicate_shop";
  throw new ApiFailure(code, MESSAGES[code] ?? "Errore del server. Riprova.");
}
