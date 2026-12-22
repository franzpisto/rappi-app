import { Component, type ReactNode } from "react";

// Shows a readable message instead of a blank page when a screen fails to render.
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("rappi render error", error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="container" style={{ padding: "48px 20px" }}>
        <h1 className="screen-title">Qualcosa non ha funzionato</h1>
        <p className="muted">Questa pagina non è riuscita a mostrarsi. I tuoi dati non sono stati toccati.</p>
        <p className="muted small">{this.state.error.message}</p>
        <p>
          <button className="btn btn-primary" type="button" onClick={() => { window.location.hash = "#/"; window.location.reload(); }}>
            Torna ai prodotti
          </button>
        </p>
      </main>
    );
  }
}
