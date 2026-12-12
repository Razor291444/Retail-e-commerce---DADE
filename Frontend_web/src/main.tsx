import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
type Product = { productId?: number; barcode: string; name: string; brand?: string; imageUrl?: string; price: number };
type Alert = { id: string; type: string; severity: "info" | "warning" | "critical"; title: string; message: string; source: string; occurred_at: string };
const query = `{ products(limit: 24) { productId barcode name brand imageUrl price } }`;
function App() {
  const [products, setProducts] = useState<Product[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [error, setError] = useState("");
  const [alertsError, setAlertsError] = useState("");
  useEffect(() => {
    fetch("/graphql", {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({query})})
      .then(async r => {if(!r.ok) throw new Error("Catalogue indisponible");return r.json();})
      .then(data => setProducts(data.data.products)).catch(e => setError(e.message));
  }, []);
  useEffect(() => {
    let active = true;
    async function loadAlerts() {
      try {
        const response = await fetch("/api/alerts?active_only=true&limit=20");
        if (!response.ok) throw new Error("Alertes indisponibles");
        const data = await response.json() as { items: Alert[] };
        if (active) {
          setAlerts(data.items);
          setAlertsError("");
        }
      } catch {
        if (active) setAlertsError("Impossible de charger les alertes.");
      }
    }
    void loadAlerts();
    const timer = window.setInterval(() => void loadAlerts(), 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  return <main><header><h1>ReMarket</h1><nav>Catalogue · Panier · Connexion · Administration</nav></header>
    <section className="alerts"><h2>Alertes en temps réel</h2>{alertsError && <p className="error">{alertsError}</p>}{alerts.length ? <div className="alert-list">{alerts.map(alert => <article className={`alert ${alert.severity}`} key={alert.id}><div className="alert-heading"><h3>{alert.title}</h3><span>{alert.severity}</span></div><p>{alert.message}</p><small>{alert.source} · {new Date(alert.occurred_at).toLocaleString()}</small></article>)}</div> : !alertsError && <p>Aucune alerte active.</p>}</section>
    <section><h2>Produits alimentaires</h2>{error && <p className="error">{error}</p>}
      <div className="grid">{products.map(p => <article key={p.barcode}><img src={p.imageUrl} /><h3>{p.name}</h3><p>{p.brand || "Marque inconnue"}</p><strong>{p.price.toFixed(2)} €</strong><button>Ajouter au panier</button></article>)}</div></section></main>;
}
createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
