import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import { useRoute } from "./lib/router";
import { Login } from "./screens/Login";
import { Products } from "./screens/Products";
import { ProductDetailScreen } from "./screens/ProductDetail";
import { Impostazioni } from "./screens/Impostazioni";
import { HeaderStatus } from "./components/HeaderStatus";
import "./refresh.css";

export function App() {
  // undefined: still loading the stored session; null: signed out.
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const route = useRoute();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (session === undefined) {
    return <p className="muted boot" aria-live="polite">Caricamento in corso...</p>;
  }
  if (session === null) return <Login />;

  const onSettings = route.name === "settings";

  return (
    <div className="app">
      <header className="app-header">
        <a href="#/" className="brand-btn" aria-label="rappi, vai ai prodotti">
          rappi
        </a>
        <nav aria-label="Principale" className="tabs">
          <a href="#/" aria-current={onSettings ? undefined : "page"}>
            Prodotti
          </a>
          <a href="#/impostazioni" aria-current={onSettings ? "page" : undefined}>
            Impostazioni
          </a>
        </nav>
        <div className="header-end">
          <HeaderStatus />
          <button type="button" className="btn btn-quiet btn-small" onClick={() => void supabase.auth.signOut()}>
            Esci
          </button>
        </div>
      </header>
      <main className="content">
        {route.name === "products" ? <Products /> : null}
        {route.name === "product" ? <ProductDetailScreen key={route.id} id={route.id} /> : null}
        {route.name === "settings" ? <Impostazioni tab={route.tab} /> : null}
      </main>
    </div>
  );
}
