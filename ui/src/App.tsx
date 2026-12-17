import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, currentSession, login, logout, whenSessionExpires, type Role, type Session } from "./api";
import { Access } from "./pages/Access";
import { Alerts, type AlertPage } from "./pages/Alerts";
import { Catalog } from "./pages/Catalog";
import { DataLake } from "./pages/DataLake";
import { Logistics } from "./pages/Logistics";
import { Observability } from "./pages/Observability";
import { Orders } from "./pages/Orders";
import { Overview } from "./pages/Overview";
import { Field, messageOf, Note, Required, useLive } from "./ui";

export interface PageProps { roles: Role[]; can: (...roles: Role[]) => boolean; go: (tab: string, search?: string) => void; search: string }

const STAFF: Role[] = ["admin", "catalog_manager", "analyst", "logistics"];
const TABS: { id: string; label: string; hint: string; roles: Role[]; page: (props: PageProps) => React.ReactNode }[] = [
  { id: "vue", label: "Vue d'ensemble", hint: "Les chiffres du jour, calculés en direct", roles: STAFF, page: Overview },
  { id: "commandes", label: "Commandes", hint: "Chaque commande, du stock au paiement", roles: ["admin", "analyst", "logistics", "customer"], page: Orders },
  { id: "catalogue", label: "Catalogue", hint: "Les produits, leur prix et leur stock", roles: [...STAFF, "customer"], page: Catalog },
  { id: "logistique", label: "Stock & entrepôts", hint: "Les ruptures, les livraisons et la place disponible", roles: ["admin", "analyst", "logistics"], page: Logistics },
  { id: "alertes", label: "Alertes", hint: "Détectées en direct par Spark à partir des événements Kafka", roles: [...STAFF, "customer"], page: Alerts },
  { id: "donnees", label: "Data Lake", hint: "Les données de l'entreprise, de la source à l'analyse", roles: ["admin", "analyst", "logistics"], page: DataLake },
  { id: "observabilite", label: "Observabilité", hint: "L'état de chaque service", roles: ["admin", "analyst"], page: Observability },
  { id: "acces", label: "Accès & rôles", hint: "Qui peut faire quoi", roles: ["admin"], page: Access },
];
export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrateur", catalog_manager: "Catalogue", analyst: "Analyste", logistics: "Logistique", service_account: "Service interne", customer: "Client",
};

function Login({ onLogin }: { onLogin: (session: Session) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError("");
    try { onLogin(await login(email.trim().toLowerCase(), password)); } catch (problem) { setError(messageOf(problem)); setBusy(false); }
  };
  return (
    <main className="login">
      <form onSubmit={submit}>
        <div className="brand"><Logo /> Market</div>
        <h1>Connexion</h1>
        <Required />
        <Field label="Email" required><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus /></Field>
        <Field label="Mot de passe" required><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
        <Note>{error}</Note>
        <button className="primary" disabled={busy}>{busy ? "Connexion..." : "Se connecter"}</button>
      </form>
    </main>
  );
}

const Logo = () => <svg viewBox="0 0 32 32" width="26" aria-hidden><rect width="32" height="32" rx="8" fill="#2563EB" /><path d="M8 23V10l8 7 8-7v13" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/** Nombre d'alertes en cours, visible depuis toutes les pages. */
function AlertBadge() {
  const { data } = useLive(() => api<AlertPage>("/v1/alerts?limit=1"), 10_000);
  return data?.total ? <b className="badge" aria-label={`${data.total} en cours`}>{data.total > 99 ? "99+" : data.total}</b> : null;
}

export function App() {
  const [session, setSession] = useState(currentSession);
  const [place, setPlace] = useState(() => ({ tab: location.hash.slice(1), search: "" }));
  useEffect(() => whenSessionExpires(() => setSession(null)), []);
  useEffect(() => {
    const listen = () => setPlace((old) => (old.tab === location.hash.slice(1) ? old : { tab: location.hash.slice(1), search: "" }));
    window.addEventListener("hashchange", listen);
    return () => window.removeEventListener("hashchange", listen);
  }, []);
  const go = useCallback((tab: string, search = "") => { setPlace({ tab, search }); location.hash = tab; window.scrollTo(0, 0); }, []);
  if (!session) return <Login onLogin={setSession} />;

  const can = (...roles: Role[]) => roles.some((role) => session.roles.includes(role));
  const allowed = TABS.filter((tab) => can(...tab.roles));
  const current = allowed.find((tab) => tab.id === place.tab) ?? allowed[0];
  const Page = current.page;
  return (
    <div className="layout">
      <aside>
        <div className="brand"><Logo /> Market</div>
        <nav aria-label="Pages">
          {TABS.map((tab) => {
            const open = allowed.includes(tab);
            return (
              <button key={tab.id} disabled={!open} className={tab === current ? "active" : ""} aria-current={tab === current ? "page" : undefined}
                title={open ? undefined : "Votre rôle n'a pas accès à cette page"} onClick={() => go(tab.id)}>
                {tab.label}{!open && <small>403</small>}{open && tab.id === "alertes" && <AlertBadge />}
              </button>
            );
          })}
        </nav>
        <div className="me">
          <strong>{session.email}</strong>
          <span>{session.roles.map((role) => ROLE_LABELS[role]).join(", ")}</span>
          <button onClick={() => { void logout(); setSession(null); }}>Se déconnecter</button>
        </div>
      </aside>
      <main>
        <div className="title"><h1>{current.label}</h1><p>{current.hint}</p></div>
        <Page key={current.id + place.search} roles={session.roles} can={can} go={go} search={place.search} />
      </main>
    </div>
  );
}
