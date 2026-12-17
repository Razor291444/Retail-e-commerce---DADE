import { useState } from "react";
import { api } from "../api";
import type { PageProps } from "../App";
import { Card, Empty, Kpi, Note, number, Pill, useLive } from "../ui";

interface Health {
  services: { job: string; name: string; kind: string; state: string; requests_per_second: number; error_rate_pct: number; p95_ms: number | null }[];
  circuit_breakers: { dependency: string; state: string }[]; stream: { lag_messages: number | null; freshness_seconds: number | null; outbox_pending: number | null };
  firing_alerts: { name: string; target: string; severity: string }[]; denied_last_hour: Record<string, number>; targets: { p95_ms: number; error_rate_pct: number; lag_messages: number };
}
const ALERTS: Record<string, string> = {
  ServiceArrete: "Service arrêté", TropDErreurs: "Trop d'erreurs", ReponsesLentes: "Réponses lentes", DisjoncteurOuvert: "Appels coupés vers un service", RetardKafka: "Retard dans Kafka",
  StreamingBloque: "Spark ne traite plus rien", OutboxPleine: "Événements en attente", DataLakeEnEchec: "Traitement du Data Lake en échec",
};
const NAMES: Record<string, string> = { inventory: "Stock", payment: "Paiement", catalog: "Catalogue", auth: "Authentification" };

export function Observability(_: PageProps) {
  const { data, error } = useLive(() => api<Health>("/v1/platform/health"), 5000);
  if (!data) return error ? <Note>{error}</Note> : <Empty>Chargement...</Empty>;
  const healthy = data.services.filter((s) => s.state === "OK").length, denied = Object.values(data.denied_last_hour).reduce((a, b) => a + b, 0);
  const late = data.stream.lag_messages !== null && data.stream.lag_messages > data.targets.lag_messages;
  return (
    <>
      <Note>{error}</Note>
      <div className="kpis">
        <Kpi label="Services en bonne santé" value={`${healthy} / ${data.services.length}`} detail={healthy === data.services.length ? "tout fonctionne" : "voir le tableau"} tone={healthy === data.services.length ? "ok" : "bad"} />
        <Kpi label="Retard du temps réel" value={data.stream.lag_messages === null ? "–" : `${number(data.stream.lag_messages)} msg`} detail={`objectif : moins de ${number(data.targets.lag_messages)}`} tone={late ? "bad" : undefined} />
        <Kpi label="Événements en attente d'envoi" value={data.stream.outbox_pending === null ? "–" : number(data.stream.outbox_pending)} detail="gardés si Kafka est arrêté" />
        <Kpi label="Accès refusés en une heure" value={number(denied)} detail={`${data.denied_last_hour["401"] ?? 0} sans connexion, ${data.denied_last_hour["403"] ?? 0} sans le bon rôle`} />
      </div>
      <Card title="Services" aside="Mesures de la dernière minute">
        <div className="scroll"><table><thead><tr><th>Service</th><th>Type</th><th className="num">Requêtes par seconde</th><th className="num">Erreurs</th><th className="num">Réponse (p95)</th><th>État</th></tr></thead>
          <tbody>{data.services.map((s) => <tr key={s.job}><td>{s.name}</td><td className="muted">{s.kind}</td><td className="num">{s.kind.startsWith("Traitement") ? "–" : number(s.requests_per_second, 2)}</td><td className="num">{s.kind.startsWith("Traitement") ? "–" : `${number(s.error_rate_pct, 1)} %`}</td><td className="num">{s.p95_ms === null ? "–" : `${number(s.p95_ms)} ms`}</td>
            <td><Pill tone={s.state === "OK" ? "ok" : s.state === "DÉGRADÉ" ? "warn" : "bad"}>{s.state === "OK" ? "OK" : s.state === "DÉGRADÉ" ? "Dégradé" : "Arrêté"}</Pill></td></tr>)}</tbody></table></div>
      </Card>
      <div className="two even">
        <Card title="Alertes techniques">
          {data.firing_alerts.length ? <ul className="plain">{data.firing_alerts.map((a, n) => <li key={n}><Pill tone={a.severity === "critical" ? "bad" : "warn"}>{ALERTS[a.name] ?? a.name}</Pill><span className="mono">{a.target}</span></li>)}</ul> : <Empty>Aucune alerte.</Empty>}
        </Card>
        <Card title="Appels du service Commandes">
          <ul className="plain">{data.circuit_breakers.map((b) => <li key={b.dependency}><span>{NAMES[b.dependency] ?? b.dependency}</span><Pill tone={b.state === "FERMÉ" ? "ok" : b.state === "OUVERT" ? "bad" : "warn"}>{b.state === "FERMÉ" ? "Normal" : b.state === "OUVERT" ? "Coupé" : "En test"}</Pill></li>)}</ul>
          {!data.circuit_breakers.length && <Empty>Pas encore d'appel.</Empty>}
        </Card>
      </div>
      <p className="foot">Pour aller plus loin, sur l'ordinateur qui héberge Zando : <a href="http://localhost:3001" target="_blank" rel="noreferrer">Grafana</a> (courbes, traces et journaux), <a href="http://localhost:9090" target="_blank" rel="noreferrer">Prometheus</a> (mesures).</p>
    </>
  );
}
