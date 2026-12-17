import { useState, type FormEvent } from "react";
import { api, productNames } from "../api";
import type { PageProps } from "../App";
import { ago, Card, dateTime, Empty, Field, messageOf, Note, number, Pager, Pill, useLive, type Tone } from "../ui";

export interface Alert { id: string; type: string; severity: "info" | "warning" | "critical"; title: string; message: string; source: string; occurred_at: string; detected_at: string; resolved_at: string | null; details: Record<string, number | string | null> }
export interface AlertPage { total: number; by_type: Record<string, number>; items: Alert[] }
interface Setting { key: string; value: number; updated_at: string }

export const KINDS: Record<string, string> = { stock_nearout: "Stock", payment_failed: "Paiement refusé", order_spike: "Pic de commandes", cart_abandoned: "Panier abandonné", warehouse_saturation: "Entrepôt plein" };
const LEVEL: Record<string, [Tone, string]> = { critical: ["bad", "Urgent"], warning: ["warn", "À surveiller"], info: ["info", "Information"] };
const SOURCES: Record<string, string> = { "inventory-service": "Service Stock", "payment-service": "Service Paiement", "order-service": "Service Commandes", "clickstream-api": "Site et mobile" };
const SETTINGS: Record<string, [string, string, number]> = {
  order_spike_count: ["Pic de commandes", "commandes en une minute", 100_000], cart_abandoned_minutes: ["Panier abandonné", "minutes sans commander", 100_000], warehouse_fill_pct: ["Entrepôt plein", "% de remplissage", 100],
};
const PAGE = 20;

/** Remplace « Produit 42 » par le vrai nom, lu dans le Catalogue. */
export async function loadAlerts(query: string): Promise<AlertPage> {
  const page = await api<AlertPage>(`/v1/alerts?${query}`);
  const names = await productNames(page.items.flatMap((a) => (typeof a.details.product_id === "number" ? [a.details.product_id] : []))).catch(() => new Map<number, string>());
  return { ...page, items: page.items.map((a) => ({ ...a, message: a.message.replace(/^Produit (\d+)/, (text, id) => names.get(Number(id)) ?? text) })) };
}

function Threshold({ setting, editable, onSaved }: { setting: Setting; editable: boolean; onSaved: () => void }) {
  const [label, unit, max] = SETTINGS[setting.key] ?? [setting.key, "", 100_000];
  const [value, setValue] = useState(String(setting.value)), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    try { await api("/v1/alerts/settings", { method: "PUT", body: { key: setting.key, value: Number(value) } }); setNote({ ok: true, text: "Enregistré. Les alertes se mettent à jour en quelques secondes." }); onSaved(); }
    catch (e) { setNote({ ok: false, text: messageOf(e) }); }
  };
  return (
    <form onSubmit={save} className="threshold">
      <Field label={label} required={editable}><span className="row"><input className="qty" type="number" min={1} max={max} value={value} onChange={(e) => setValue(e.target.value)} disabled={!editable} required />{unit}</span></Field>
      {editable && <button disabled={!value || Number(value) === setting.value}>Enregistrer</button>}
      {note && <Note tone={note.ok ? "ok" : "bad"}>{note.text}</Note>}
    </form>
  );
}

export function Alerts({ can, go }: PageProps) {
  const [kind, setKind] = useState(""), [status, setStatus] = useState("active"), [offset, setOffset] = useState(0);
  const staff = can("admin", "catalog_manager", "analyst", "logistics");
  const alerts = useLive(() => loadAlerts(`status=${status}&limit=${PAGE}&offset=${offset}${kind && `&type=${kind}`}`), 5000, [kind, status, offset]);
  const settings = useLive(async () => (staff ? (await api<{ items: Setting[] }>("/v1/alerts/settings")).items : []), 60_000);
  const choose = (value: string) => { setKind(value); setOffset(0); };
  const total = Object.values(alerts.data?.by_type ?? {}).reduce((a, b) => a + b, 0);
  return (
    <>
      <div className="toolbar">
        <div className="chips">
          <button className={kind ? "" : "on"} onClick={() => choose("")}>Toutes {number(total)}</button>
          {Object.entries(KINDS).filter(([k]) => staff || k === "payment_failed" || k === "cart_abandoned").map(([k, label]) => <button key={k} className={k === kind ? "on" : ""} onClick={() => choose(k)}>{label} {number(alerts.data?.by_type[k] ?? 0)}</button>)}
        </div>
        <span className="grow" />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }} aria-label="État des alertes"><option value="active">En cours</option><option value="resolved">Terminées</option><option value="all">Tout l'historique</option></select>
      </div>
      <Note>{alerts.error}</Note>
      <Card>
        <div className="scroll"><table>
          <thead><tr><th>Niveau</th><th>Alerte</th><th>Source</th><th>Date</th><th>État</th></tr></thead>
          <tbody>{alerts.data?.items.map((a) => <tr key={a.id}>
            <td><Pill tone={LEVEL[a.severity]?.[0] ?? "mute"}>{LEVEL[a.severity]?.[1] ?? a.severity}</Pill></td>
            <td><strong>{a.title}</strong><br /><span className="muted">{a.message}</span></td>
            <td className="muted">{SOURCES[a.source] ?? a.source}</td>
            <td className="when" title={`Détectée par Spark : ${dateTime(a.detected_at)}`}>{dateTime(a.occurred_at)}<br /><span className="muted">{ago(a.occurred_at)}</span></td>
            <td>{a.resolved_at ? <Pill tone="ok">Terminée</Pill> : a.type === "stock_nearout" && can("admin", "logistics") ? <button onClick={() => go("logistique", String(a.details.product_id))}>Réapprovisionner</button> : <Pill tone="mute">En cours</Pill>}</td></tr>)}</tbody>
        </table></div>
        {alerts.data?.items.length === 0 && <Empty>Aucune alerte.</Empty>}
        <Pager offset={offset} limit={PAGE} total={alerts.data?.total ?? 0} onChange={setOffset} />
      </Card>
      {staff && <Card title="Seuils" aside="Le seuil de stock se règle produit par produit, dans Stock & entrepôts.">
        <Note>{settings.error}</Note>
        <div className="thresholds">{settings.data?.map((s) => <Threshold key={s.key} setting={s} editable={can("admin")} onSaved={() => void settings.refresh()} />)}</div>
      </Card>}
    </>
  );
}
