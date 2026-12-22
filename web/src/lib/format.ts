import type { Currency } from "./types";

// "1'922.00 CHF" for francs, "749,31 €" and "1.234,56 €" for euros.
export function formatPrice(amount: number | string, currency: Currency | string | null | undefined): string {
  // Numeric columns can arrive as strings from the API: coerce instead of crashing the page.
  const fixed = Number(amount).toFixed(2);
  const [int, dec] = fixed.split(".");
  if (currency === "EUR") {
    return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${dec} €`;
  }
  return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, "'")}.${dec} ${currency ?? ""}`.trim();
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

const zurich = new Intl.DateTimeFormat("it-IT", {
  timeZone: "Europe/Zurich",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "mai";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "mai";
  return zurich.format(d).replace(",", "");
}

export function formatDay(day: string): string {
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y.slice(2)}`;
}

export function availabilityLabel(a: string | null | undefined): string | null {
  if (a === "in_stock") return "disponibile";
  if (a === "out_of_stock") return "non disponibile";
  return null;
}

// Status of a tracker in Italian. Internal codes never reach the screen.
export function statusLabel(status: string | null | undefined): string {
  if (status === null || status === undefined) return "in attesa del primo controllo";
  if (status === "ok") return "ok";
  if (status === "blocked") return "bloccato";
  return "errore di lettura";
}

export const INTERVAL_OPTIONS: { value: number; label: string }[] = [
  { value: 15, label: "15 min" },
  { value: 30, label: "30 min" },
  { value: 60, label: "1 ora" },
  { value: 120, label: "2 ore" },
  { value: 360, label: "6 ore" },
  { value: 1440, label: "24 ore" },
];

export const CONDITION_LABEL: Record<"new" | "used", string> = { new: "nuovo", used: "usato" };
