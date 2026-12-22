import { useEffect, useState } from "react";

export type SettingsTab = "generale" | "negozi" | "stato";

export type Route =
  | { name: "products" }
  | { name: "product"; id: string }
  | { name: "settings"; tab: SettingsTab };

export const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: "generale", label: "Generale" },
  { id: "negozi", label: "Negozi" },
  { id: "stato", label: "Stato" },
];

// Old routes, kept as redirects: #/stato and #/negozi open the matching tab of Impostazioni.
const LEGACY: Record<string, string> = { "/stato": "/impostazioni/stato", "/negozi": "/impostazioni/negozi" };

export function legacyTarget(hash: string): string | null {
  return LEGACY[hash.replace(/^#/, "")] ?? null;
}

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, "");
  const m = path.match(/^\/prodotto\/([0-9a-f-]{36})$/i);
  if (m) return { name: "product", id: m[1] };
  const s = path.match(/^\/impostazioni(?:\/([a-z]+))?$/);
  if (s) {
    const tab = SETTINGS_TABS.find((t) => t.id === s[1]);
    return { name: "settings", tab: tab ? tab.id : "generale" };
  }
  const legacy = legacyTarget(path);
  if (legacy) return parseRoute(`#${legacy}`);
  return { name: "products" };
}

export function go(path: string): void {
  window.location.hash = path;
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onChange = () => {
      const legacy = legacyTarget(window.location.hash);
      if (legacy) {
        go(legacy);
        return;
      }
      setRoute(parseRoute(window.location.hash));
    };
    onChange();
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}
