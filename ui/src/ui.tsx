// Petites briques partagées par toutes les pages.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

export const euros = (cents: number, digits = 2) =>
  (cents / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: digits, maximumFractionDigits: digits });
export const number = (value: number, digits = 0) => value.toLocaleString("fr-FR", { maximumFractionDigits: digits });
export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
export const ago = (iso: string) => {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "à l'instant";
  if (seconds < 3600) return `il y a ${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `il y a ${Math.floor(seconds / 3600)} h`;
  return dateTime(iso);
};
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Erreur inconnue.");

/** Charge des données puis les rafraîchit. En cas d'erreur, les dernières données connues restent affichées. */
export function useLive<T>(load: () => Promise<T>, every: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const turn = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const result = await load();
      if (mine === turn.current) { setData(result); setError(""); }
    } catch (problem) {
      if (mine === turn.current) setError(messageOf(problem));
    }
  }, deps);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, every);
    return () => { window.clearInterval(timer); turn.current++; };
  }, [refresh, every]);
  return { data, error, refresh };
}

export function useDebounced<T>(value: T, delay = 300): T {
  const [late, setLate] = useState(value);
  useEffect(() => { const timer = window.setTimeout(() => setLate(value), delay); return () => window.clearTimeout(timer); }, [value, delay]);
  return late;
}

export type Tone = "ok" | "warn" | "bad" | "info" | "mute";
export const Pill = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`pill ${tone}`}><i />{children}</span>;
export const Note = ({ tone = "bad", children }: { tone?: Tone; children: ReactNode }) => (children ? <p className={`note ${tone}`} role="status">{children}</p> : null);
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

/** Champ de formulaire : étoile si obligatoire, « ? » qui explique ce qui est attendu. */
export function Field({ label, required, hint, aside, children }: { label: string; required?: boolean; hint?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <label>
      <span className="field-label"><span>{label}{required && <em title="Champ obligatoire"> *</em>}</span>
        {hint && <span className="hint" tabIndex={0} role="note" aria-label={hint} data-tip={hint} onClick={(e) => e.preventDefault()}>?</span>}
        {aside && <small>{aside}</small>}</span>
      {children}
    </label>
  );
}
export const Required = () => <p className="required"><em>*</em> Champ obligatoire</p>;

export function Card({ title, aside, children, className = "" }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {title && <header><h2>{title}</h2>{aside && <span className="aside">{aside}</span>}</header>}
      {children}
    </section>
  );
}

export function Kpi({ label, value, detail, tone, onClick }: { label: string; value: string; detail: ReactNode; tone?: Tone; onClick?: () => void }) {
  const body = <><span className="kpi-label">{label}</span><strong>{value}</strong><span className={`kpi-detail ${tone ?? ""}`}>{detail}</span></>;
  return onClick ? <button className="kpi" onClick={onClick}>{body}</button> : <div className="kpi">{body}</div>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className={wide ? "wide" : ""} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="dialog">
        <header><h2>{title}</h2><button className="icon" aria-label="Fermer" onClick={onClose}>×</button></header>
        {children}
      </div>
    </dialog>
  );
}

export const Progress = ({ value, tone }: { value: number; tone: Tone }) => (
  <div className={`progress ${tone}`} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.min(100, value)}%` }} /></div>
);

export function Pager({ offset, limit, total, onChange }: { offset: number; limit: number; total: number; onChange: (offset: number) => void }) {
  if (!total) return null;
  return (
    <nav className="pager" aria-label="Pages">
      <span>{number(offset + 1)} à {number(Math.min(offset + limit, total))} sur {number(total)}</span>
      <button disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>Précédent</button>
      <button disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>Suivant</button>
    </nav>
  );
}
