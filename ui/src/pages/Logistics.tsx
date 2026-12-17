import { useState } from "react";
import { api } from "../api";
import type { PageProps } from "../App";
import { ago, Card, dateTime, Empty, euros, messageOf, Modal, Note, number, Pill, Progress, useLive } from "../ui";

interface Warehouse { id: number; name: string; city: string; capacity_units: number; stored_units: number; fill_rate_pct: number; status: string }
interface Dataset { name: string; zone: string; description: string; source: string; owner: string; sensitivity: string; path: string; columns: { name: string; type: string }[]; row_count: number; delta_version: number; updated_at: string }
interface Lake {
  datasets: Dataset[]; quality: { dataset: string; rule: string; rows_checked: number; rows_failed: number; status: string }[];
  runs: { run_id: string; trigger: string; started_at: string; finished_at: string | null; status: string; rows_read: number; rows_rejected: number; error: string | null }[];
  versions: { dataset: string; version: number; committed_at: string; operation: string; row_count: number; revenue_cents: number | null }[];
}
const ZONES: [string, string, string][] = [["raw", "Raw", "Données telles que reçues"], ["staging", "Staging", "Contrôlées et nettoyées"], ["curated", "Curated", "Croisées entre services"], ["consumption", "Consumption", "Prêtes pour l'analyse"], ["quarantine", "Quarantaine", "Lignes rejetées"]];

export function Logistics({ can }: PageProps) {
  const [zone, setZone] = useState("raw"), [detail, setDetail] = useState<Dataset | null>(null), [message, setMessage] = useState("");
  const warehouses = useLive(async () => (await api<{ items: Warehouse[] }>("/v1/warehouses")).items, 5000);
  const lake = useLive(() => api<Lake>("/v1/lake"), 5000);
  const data = lake.data, last = data?.runs[0], failed = data?.quality.filter((q) => q.rows_failed).length ?? 0;
  const launch = async () => { try { await api("/v1/lake/runs", { method: "POST" }); setMessage("Traitement demandé."); } catch (e) { setMessage(messageOf(e)); } };
  return (
    <>
      <Note>{warehouses.error}</Note>
      <div className="warehouses">{warehouses.data?.map((w) => { const full = w.fill_rate_pct > 90; return (
        <Card key={w.id}>
          <div className="row between"><strong>{w.name}</strong>{full ? <Pill tone="bad">Saturation</Pill> : <Pill tone="ok">Normal</Pill>}</div>
          <p className="big">{number(w.fill_rate_pct, 1)} %</p><Progress value={w.fill_rate_pct} tone={full ? "bad" : "info"} />
          <p className="muted">{number(w.stored_units)} unités sur {number(w.capacity_units)}</p>
        </Card>); })}</div>
      <Note>{lake.error}</Note><Note tone="info">{message}</Note>
      <Card title="Data Lake" aside={can("admin") && <button onClick={launch} disabled={last?.status === "RUNNING"}>{last?.status === "RUNNING" ? "Traitement en cours..." : "Lancer un traitement"}</button>}>
        <div className="zones">{ZONES.map(([id, label, text]) => { const inZone = data?.datasets.filter((d) => d.zone === id) ?? []; return (
          <button key={id} className={zone === id ? "on" : ""} onClick={() => setZone(id)}><strong>{label}</strong><span>{text}</span><em>{inZone.length} jeu(x) · {number(inZone.reduce((s, d) => s + d.row_count, 0))} lignes</em></button>); })}</div>
        <div className="scroll"><table className="click"><thead><tr><th>Jeu de données</th><th>Contenu</th><th>Source</th><th className="num">Lignes</th><th className="num">Version</th><th>Mis à jour</th></tr></thead>
          <tbody>{data?.datasets.filter((d) => d.zone === zone).map((d) => <tr key={d.name} onClick={() => setDetail(d)}><td><button className="link mono">{d.name.split(".")[1]}</button></td><td>{d.description}</td><td className="muted">{d.source}</td><td className="num">{number(d.row_count)}</td><td className="num">{d.delta_version}</td><td>{ago(d.updated_at)}</td></tr>)}</tbody></table></div>
        {data && !data.datasets.some((d) => d.zone === zone) && <Empty>{zone === "quarantine" ? "Aucune ligne rejetée." : "Pas encore de données : le premier traitement est en cours."}</Empty>}
      </Card>
      <div className="two even">
        <Card title="Qualité des données" aside={data && data.quality.length > 0 && (failed ? `${failed} règle(s) non respectée(s)` : "Toutes les règles sont respectées")}>
          <div className="scroll mid"><table><thead><tr><th>Jeu</th><th>Règle</th><th className="num">Lignes</th><th>Résultat</th></tr></thead>
            <tbody>{data?.quality.map((q) => <tr key={q.dataset + q.rule}><td className="mono">{q.dataset}</td><td>{q.rule}</td><td className="num">{number(q.rows_checked)}</td><td>{q.rows_failed ? <Pill tone="bad">{number(q.rows_failed)} rejetée(s)</Pill> : <Pill tone="ok">Respectée</Pill>}</td></tr>)}</tbody></table></div>
          {data?.quality.length === 0 && <Empty>Pas encore de contrôle.</Empty>}
        </Card>
        <div className="stack">
          <Card title="Remonter dans le temps" aside="consumption.daily_sales">
            <div className="scroll short"><table><thead><tr><th>Version</th><th>Date</th><th className="num">Jours</th><th className="num">Chiffre d'affaires</th></tr></thead>
              <tbody>{data?.versions.map((v) => <tr key={v.dataset + v.version}><td>{v.version}</td><td>{dateTime(v.committed_at)}</td><td className="num">{v.row_count}</td><td className="num">{v.revenue_cents === null ? "–" : euros(v.revenue_cents)}</td></tr>)}</tbody></table></div>
            {data?.versions.length === 0 && <Empty>Pas encore de version.</Empty>}
          </Card>
          <Card title="Derniers traitements">
            <div className="scroll short"><table><tbody>{data?.runs.map((r) => <tr key={r.run_id} title={r.error ?? undefined}><td>{dateTime(r.started_at)}</td><td className="muted">{r.trigger}</td><td className="num">{number(r.rows_read ?? 0)} lues</td><td>{r.status === "SUCCEEDED" ? <Pill tone="ok">Réussi</Pill> : r.status === "RUNNING" ? <Pill tone="info">En cours</Pill> : <Pill tone="bad">Échec</Pill>}</td></tr>)}</tbody></table></div>
          </Card>
        </div>
      </div>
      {detail && <Modal title={detail.name} onClose={() => setDetail(null)} wide>
        <p>{detail.description}</p>
        <dl><dt>Responsable</dt><dd>{detail.owner}</dd><dt>Sensibilité</dt><dd>{detail.sensitivity}</dd><dt>Source</dt><dd>{detail.source}</dd><dt>Emplacement</dt><dd className="mono">{detail.path}</dd></dl>
        <div className="scroll mid"><table><thead><tr><th>Colonne</th><th>Type</th></tr></thead><tbody>{detail.columns.map((c) => <tr key={c.name}><td className="mono">{c.name}</td><td className="mono muted">{c.type.length > 60 ? `${c.type.slice(0, 60)}…` : c.type}</td></tr>)}</tbody></table></div>
      </Modal>}
    </>
  );
}
