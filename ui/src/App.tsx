import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, currentSession, internationalPhone, login, loginWithCode, logout, requestCode, whenSessionExpires, type Role, type Session } from "./api";
import { Access } from "./pages/Access";
import { Alerts, type AlertPage } from "./pages/Alerts";
import { Catalog } from "./pages/Catalog";
import { Logistics } from "./pages/Logistics";
import { Observability } from "./pages/Observability";
import { Orders } from "./pages/Orders";
import { Overview } from "./pages/Overview";
import { Field, messageOf, Note, useLive } from "./ui";

export interface PageProps { roles: Role[]; can: (...roles: Role[]) => boolean; go: (tab: string, search?: string) => void; search: string }

const STAFF: Role[] = ["admin", "catalog_manager", "analyst", "logistics"];
const TABS: { id: string; label: string; hint: string; roles: Role[]; page: (props: PageProps) => React.ReactNode }[] = [
  { id: "vue", label: "Vue d'ensemble", hint: "Les chiffres du jour, calculés en direct", roles: STAFF, page: Overview },
  { id: "commandes", label: "Commandes", hint: "Chaque commande, du stock au paiement", roles: ["admin", "analyst", "logistics", "customer"], page: Orders },
  { id: "catalogue", label: "Catalogue", hint: "Les produits, leur prix et leur stock", roles: [...STAFF, "customer"], page: Catalog },
  { id: "logistique", label: "Stock & entrepôts", hint: "Les ruptures, les livraisons et la place disponible", roles: ["admin", "analyst", "logistics"], page: Logistics },
  { id: "alertes", label: "Alertes", hint: "Détectées en direct par Spark à partir des événements Kafka", roles: [...STAFF, "customer"], page: Alerts },
  { id: "observabilite", label: "Observabilité", hint: "L'état de chaque service", roles: ["admin", "analyst"], page: Observability },
  { id: "acces", label: "Accès & rôles", hint: "Qui peut faire quoi", roles: ["admin"], page: Access },
];
export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrateur", catalog_manager: "Catalogue", analyst: "Analyste", logistics: "Logistique", service_account: "Service interne", customer: "Client",
};

const RESEND = 30;

/** Deux façons de se connecter : le mot de passe, ou un code reçu par SMS. */
function Login({ onLogin }: { onLogin: (session: Session) => void }) {
  const [way, setWay] = useState<"email" | "sms">("email");
  const [email, setEmail] = useState(""), [password, setPassword] = useState("");
  const [phone, setPhone] = useState(""), [sentTo, setSentTo] = useState(""), [code, setCode] = useState(""), [wait, setWait] = useState(0), [realSms, setRealSms] = useState(true);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { if (!wait) return; const timer = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(timer); }, [wait]);
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await work(); } catch (problem) { setError(messageOf(problem)); }
    setBusy(false);
  };
  const sendCode = () => run(async () => {
    const number = internationalPhone(phone);
    if (!number) throw new Error("Ce numéro n'est pas valide. Exemple : 06 12 34 56 78.");
    setRealSms(await requestCode(number)); setSentTo(number); setCode(""); setWait(RESEND);
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (way === "sms" && !sentTo) void sendCode();
    else void run(async () => onLogin(way === "email" ? await login(email.trim().toLowerCase(), password) : await loginWithCode(sentTo, code)));
  };
  const choose = (next: "email" | "sms") => { setWay(next); setError(""); };
  return (
    <main className="login">
      <form onSubmit={submit}>
        <div className="brand"><Logo /> Zando</div>
        <h1>Connexion</h1>
        <div className="tabs" role="tablist" aria-label="Moyen de connexion">
          <button type="button" role="tab" aria-selected={way === "email"} onClick={() => choose("email")}>Email</button>
          <button type="button" role="tab" aria-selected={way === "sms"} onClick={() => choose("sms")}>Code par SMS</button>
        </div>
        {way === "email" && <>
          <Field label="Email" required><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus /></Field>
          <Field label="Mot de passe" required><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
        </>}
        {way === "sms" && !sentTo && <Field label="Numéro de téléphone" required hint="Le numéro enregistré sur votre compte."><input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="06 12 34 56 78" autoComplete="tel" required autoFocus /></Field>}
        {way === "sms" && sentTo && <>
          <p className="muted">{realSms ? <>Si le {sentTo} est enregistré sur un compte, un code vient de lui être envoyé.</>
            : <>Mode démonstration : aucun vrai SMS n'est envoyé. Si le {sentTo} est enregistré sur un compte, son code s'affiche sur <a href="http://localhost:8091" target="_blank" rel="noreferrer">le téléphone de démonstration</a>.</>} Il est valable 5 minutes.</p>
          <Field label="Code reçu" required><input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" title="6 chiffres" required autoFocus /></Field>
        </>}
        <Note>{error}</Note>
        <button className="primary" disabled={busy}>{way === "sms" && !sentTo ? (busy ? "Envoi..." : "Recevoir un code") : busy ? "Connexion..." : "Se connecter"}</button>
        {way === "sms" && sentTo && <p className="row between"><button type="button" className="link" onClick={() => { setSentTo(""); setError(""); }}>Changer de numéro</button>
          <button type="button" className="link" disabled={busy || wait > 0} onClick={sendCode}>{wait ? `Renvoyer dans ${wait} s` : "Renvoyer le code"}</button></p>}
      </form>
    </main>
  );
}

const Logo = () => <img className="logo" src="/logo.png" width="32" height="32" alt="" />;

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
        <div className="brand"><Logo /> Zando</div>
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
