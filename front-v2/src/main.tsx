import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/ambiance.css";

// Se algo quebrar, mostra um aviso com "Recarregar" em vez da tela branca.
class CrashGuard extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("Ambiance: erro na interface", error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="crash-guard" role="alert">
        <p>Algo deu errado ao desenhar o mapa.</p>
        <button type="button" onClick={() => window.location.reload()}>
          Recarregar
        </button>
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <CrashGuard>
      <App />
    </CrashGuard>
  </React.StrictMode>,
);
