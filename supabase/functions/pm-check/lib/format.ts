// User-facing formatting shared by alerts and the Telegram bot. Pure functions; the shop table is the only import.

// "1'922.00 CHF" for Swiss francs, "749,31 €" and "1.234,56 €" for euros.
export function formatPrice(amount: number, currency: string): string {
  const fixed = amount.toFixed(2);
  const [int, dec] = fixed.split(".");
  if (currency === "EUR") {
    const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    return `${grouped},${dec} €`;
  }
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, "'");
  return `${grouped}.${dec} ${currency}`;
}

// Shop label: the host of the link, or a readable form of the shop key.
export function sourceLabel(source: string, url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    // no link at hand: "custom_my_shop" reads "My shop"
    const name = String(source).replace(/^custom_/, "").replace(/_/g, " ").trim();
    return name && name !== "generic" ? name.charAt(0).toUpperCase() + name.slice(1) : "Sito";
  }
}

// "disponibile" / "non disponibile"; null when unknown (the caller omits the field).
export function availabilityLabel(a: string | null | undefined): string | null {
  if (a === "in_stock") return "disponibile";
  if (a === "out_of_stock") return "non disponibile";
  return null;
}

// Last check time in Europe/Zurich, "HH:MM".
export function zurichTime(iso: string | Date | null | undefined): string | null {
  if (!iso) return null;
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Zurich", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
}
