import { useState } from "react";
import { api, productNames } from "../api";
import type { PageProps } from "../App";
import { ago, Card, Empty, euros, Kpi, Note, number, Pill, useLive, type Tone } from "../ui";

interface Totals { orders_created: number; orders_confirmed: number; orders_failed: number; revenue_cents: number; average_basket_cents: number }
interface Summary { today: Totals; yesterday_same_time: Totals; by_hour: { hour: number; orders: number; revenue_cents: number }[]; last_stream_update: string | null }
interface StockLine { product_id: number; warehouse_id: number; warehouse_name?: string; available_quantity: number; reorder_threshold: number }
interface Alerts { total: number; by_type: Record<string, number>; items: { id: string; type: string; severity: string; title: string; message: string; occurred_at: string; details: Record<string, number> }[] }

const KINDS: Record<string, string> = { stock_nearout: "Stock", payment_failed: "Paiement", warehouse_saturation: "Entrepôt", order_spike: "Pic de commandes", cart_abandoned: "Panier" };

function Trend({ now, before }: { now: number; before: number }) {
  if (!before) return <>pas de comparaison hier</>;
  const change = Math.round((100 * (now - before)) / before);
  return <>{change >= 0 ? "+" : ""}{change} % par rapport à hier, même heure</>;
}

function HourChart({ hours }: { hours: Summary["by_hour"] }) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const step = (() => { const max = Math.max(4, ...hours.map((h) => h.orders)); return [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => s * 4 >= max) ?? Math.ceil(max / 4); })();
  const top = step * 4, W = 720, H = 220, left = 34, bottom = 22, slot = (W - left) / 24, y = (v: number) => (H - bottom) * (1 - v / top);
  const shown = active === null ? null : hours[active];
  return (
    <Card title="Commandes par heure" aside={<button className="link" onClick={() => setTable(!table)}>{table ? "Voir le graphique" : "Voir le tableau"}</button>}>
      {table ? (
        <div className="scroll short"><table><thead><tr><th>Heure</th><th className="num">Commandes</th><th className="num">Chiffre d'affaires</th></tr></thead>
          <tbody>{hours.filter((h) => h.orders).map((h) => <tr key={h.hour}><td>{h.hour} h</td><td className="num">{number(h.orders)}</td><td className="num">{euros(h.revenue_cents)}</td></tr>)}</tbody></table></div>
      ) : (
        <div className="chart">
          <svg viewBox={`0 -8 ${W} ${H + 8}`} role="img" aria-label="Nombre de commandes payées par heure aujourd'hui" onMouseLeave={() => setActive(null)}>
            {[0, 1, 2, 3, 4].map((n) => <g key={n}><line x1={left} x2={W} y1={y(n * step)} y2={y(n * step)} className="grid" /><text x={left - 8} y={y(n * step) + 4} textAnchor="end">{n * step}</text></g>)}
            {hours.map((h, i) => {
              const x = left + i * slot + 4, width = slot - 8, top_ = y(h.orders), height = H - bottom - top_, r = Math.min(4, height);
              return (
                <g key={h.hour} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)} tabIndex={h.orders ? 0 : undefined} aria-label={`${h.hour} h : ${h.orders} commandes`}>
                  <rect x={left + i * slot} y={0} width={slot} height={H - bottom} fill="transparent" />
                  {h.orders > 0 && <path className={active === null || active === i ? "bar" : "bar dim"} d={`M${x},${H - bottom}V${top_ + r}q0,${-r} ${r},${-r}h${width - 2 * r}q${r},0 ${r},${r}V${H - bottom}z`} />}
                  {i % 3 === 0 && <text x={left + i * slot + slot / 2} y={H - 5} textAnchor="middle">{h.hour} h</text>}
                </g>
              );
            })}
          </svg>
          {shown && <div className="tooltip" style={{ left: `${((left + (active! + 0.5) * slot) / W) * 100}%` }}><strong>{number(shown.orders)} commandes</strong>{euros(shown.revenue_cents)} entre {shown.hour} h et {shown.hour + 1} h</div>}
        </div>
      )}
    </Card>
  );
}

export function Overview({ go, can }: PageProps) {
  const [kind, setKind] = useState("");
  const summary = useLive(() => api<Summary>("/v1/dashboard/summary"), 5000);
  const stock = useLive(() => api<{ products: number; out_of_stock: number; low_stock: number; out_of_stock_rate_pct: number }>("/v1/inventory/summary"), 5000);
  const alerts = useLive(() => api<Alerts>(`/v1/alerts?limit=30${kind ? `&type=${kind}` : ""}`), 5000, [kind]);
  const low = useLive(async () => {
    const lines = (await api<{ items: StockLine[] }>("/v1/inventory?low_stock=true&limit=8")).items;
    if (!lines.length) return [];
    const ids = [...new Set(lines.map((l) => l.product_id))];
    const [names, sales] = await Promise.all([productNames(ids),
      api<{ items: { product_id: number; units_per_hour: number }[] }>(`/v1/dashboard/product-sales?${ids.map((id) => `product_ids=${id}`).join("&")}`)]);
    const speed = new Map(sales.items.map((s) => [s.product_id, s.units_per_hour]));
    return lines.map((l) => ({ ...l, name: names.get(l.product_id) ?? `Produit ${l.product_id}`, speed: speed.get(l.product_id) ?? 0 }));
  }, 10000);

  const s = summary.data, i = stock.data;
  return (
    <>
      <Note>{summary.error || stock.error}</Note>
      <div className="kpis">
        <Kpi label="Commandes payées aujourd'hui" value={s ? number(s.today.orders_confirmed) : "–"} detail={s && <Trend now={s.today.orders_confirmed} before={s.yesterday_same_time.orders_confirmed} />} onClick={can("admin", "analyst", "logistics") ? () => go("commandes") : undefined} />
        <Kpi label="Chiffre d'affaires" value={s ? euros(s.today.revenue_cents, 0) : "–"} detail={s && <Trend now={s.today.revenue_cents} before={s.yesterday_same_time.revenue_cents} />} onClick={can("admin", "analyst", "logistics") ? () => go("commandes") : undefined} />
        <Kpi label="Panier moyen" value={s ? euros(s.today.average_basket_cents) : "–"} detail={s && `${number(s.today.orders_failed)} commande(s) refusée(s)`} />
        <Kpi label="Produits en rupture" value={i ? `${number(i.out_of_stock_rate_pct, 2)} %` : "–"} detail={i && `${i.out_of_stock} en rupture, ${i.low_stock} presque`} tone={i && i.out_of_stock_rate_pct > 2 ? "bad" : undefined} onClick={() => go("catalogue")} />
      </div>
      <div className="two">
        <div className="stack">
          {s ? <HourChart hours={s.by_hour} /> : <Card title="Commandes par heure"><Empty>Chargement...</Empty></Card>}
          <Card title="Produits en tension de stock">
            <Note>{low.error}</Note>
            <div className="scroll"><table>
              <thead><tr><th>Produit</th><th>Entrepôt</th><th className="num">Stock restant</th><th className="num">Ventes par heure</th><th>Statut</th></tr></thead>
              <tbody>{low.data?.map((l) => <tr key={`${l.product_id}-${l.warehouse_id}`}><td>{l.name}</td><td>{l.warehouse_name?.replace("Entrepôt ", "")}</td><td className="num">{l.available_quantity}</td><td className="num">{number(l.speed, 1)}</td>
                <td>{l.available_quantity === 0 ? <Pill tone="bad">Rupture</Pill> : <Pill tone="warn">Bientôt vide</Pill>}</td></tr>)}</tbody>
            </table></div>
            {low.data?.length === 0 && <Empty>Aucun produit en tension.</Empty>}
          </Card>
        </div>
        <Card title="Alertes en direct" aside={alerts.data && `${number(alerts.data.total)} active(s)`} className="alerts">
          <div className="chips">
            <button className={kind ? "" : "on"} onClick={() => setKind("")}>Toutes</button>
            {Object.entries(KINDS).filter(([k]) => k === kind || alerts.data?.by_type[k]).map(([k, label]) => <button key={k} className={k === kind ? "on" : ""} onClick={() => setKind(k)}>{label} {alerts.data?.by_type[k] ?? 0}</button>)}
          </div>
          <Note>{alerts.error}</Note>
          <ul>{alerts.data?.items.map((a) => <li key={a.id} className={(a.severity === "critical" ? "bad" : "warn") as Tone}><strong>{a.title}</strong><span>{a.message}</span><time>{ago(a.occurred_at)}</time></li>)}</ul>
          {alerts.data?.items.length === 0 && <Empty>Aucune alerte.</Empty>}
        </Card>
      </div>
      {s?.last_stream_update && <p className="foot">Chiffres calculés par Spark, mis à jour {ago(s.last_stream_update)}.</p>}
    </>
  );
}
