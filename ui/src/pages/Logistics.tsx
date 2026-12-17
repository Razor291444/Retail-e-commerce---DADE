import { useState, type FormEvent } from "react";
import { api, graphql, productNames } from "../api";
import type { PageProps } from "../App";
import { Card, Empty, Field, Kpi, messageOf, Modal, Note, number, Pager, Pill, Progress, Required, useDebounced, useLive } from "../ui";

interface Warehouse { id: number; name: string; capacity_units: number; stored_units: number; fill_rate_pct: number; status: string }
interface Line { product_id: number; warehouse_id: number; warehouse_name: string; quantity: number; reserved_quantity: number; available_quantity: number; reorder_threshold: number; status: "RUPTURE" | "FAIBLE" | "OK"; name: string }
interface Summary { products: number; out_of_stock: number; low_stock: number; lines: { out: number; low: number; total: number } }
const PAGE = 20;
const short = (name: string) => name.replace("Entrepôt ", "");
const Status = ({ line }: { line: Line }) => (line.status === "RUPTURE" ? <Pill tone="bad">Rupture</Pill> : line.status === "FAIBLE" ? <Pill tone="warn">Stock bas</Pill> : <Pill tone="ok">En stock</Pill>);

function Restock({ line, room, onClose, onSaved }: { line: Line; room: number | null; onClose: () => void; onSaved: (text: string) => void }) {
  const [quantity, setQuantity] = useState(String(Math.max(10, line.reorder_threshold * 3 - line.available_quantity)));
  const [threshold, setThreshold] = useState(String(line.reorder_threshold)), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const after = await api<Line>(`/v1/inventory/${line.product_id}/restock`, { method: "POST", body: { warehouse_id: line.warehouse_id, quantity: Number(quantity), reorder_threshold: Number(threshold) } });
      onSaved(`${line.name} : ${number(after.available_quantity)} unités disponibles à ${short(line.warehouse_name)}.`);
    } catch (e) { setError(messageOf(e)); setBusy(false); }
  };
  return (
    <Modal title="Réapprovisionner" onClose={onClose}><form onSubmit={submit}>
      <p><strong>{line.name}</strong><br /><span className="muted">{line.warehouse_name}</span></p>
      <dl><dt>Disponible</dt><dd>{number(line.available_quantity)}</dd><dt>Réservé par des commandes</dt><dd>{number(line.reserved_quantity)}</dd>{room !== null && <><dt>Place libre dans l'entrepôt</dt><dd>{number(room)}</dd></>}</dl>
      <Required />
      <div className="pair">
        <Field label="Unités à ajouter" required hint="Ce que vous recevez. Le nombre est ajouté au stock actuel."><input type="number" min={0} max={room ?? undefined} value={quantity} onChange={(e) => setQuantity(e.target.value)} required autoFocus /></Field>
        <Field label="Seuil d'alerte" required hint="Une alerte part quand il reste ce nombre d'unités ou moins."><input type="number" min={0} value={threshold} onChange={(e) => setThreshold(e.target.value)} required /></Field>
      </div>
      <p className="muted">Disponible après l'ajout : {number(line.available_quantity + (Number(quantity) || 0))}</p>
      <Note>{error}</Note>
      <footer><button type="button" onClick={onClose}>Annuler</button><button className="primary" disabled={busy}>{busy ? "Enregistrement..." : "Enregistrer"}</button></footer>
    </form></Modal>
  );
}

export function Logistics({ can, search: wanted }: PageProps) {
  const edit = can("admin", "logistics");
  const [text, setText] = useState(wanted), [state, setState] = useState(wanted ? "" : "tension"), [place, setPlace] = useState(""), [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<Line | null>(null), [message, setMessage] = useState("");
  const search = useDebounced(text.trim());
  const warehouses = useLive(async () => (await api<{ items: Warehouse[] }>("/v1/warehouses")).items, 5000);
  const summary = useLive(() => api<Summary>("/v1/inventory/summary"), 5000);
  const list = useLive(async () => {
    let ids: number[] = [];
    if (search) {       // le nom est dans le Catalogue, la quantité dans le Stock
      ids = /^\d{1,7}$/.test(search) ? [Number(search)]
        : (await graphql<{ products: { items: { productId: number }[] } }>("query($s: String) { products(filter: {search: $s}, limit: 100) { items { productId } } }", { s: search })).products.items.map((p) => p.productId);
      if (!ids.length) return { total: 0, items: [] as Line[] };
    }
    const page = await api<{ total: number; items: Line[] }>(`/v1/inventory?limit=${PAGE}&offset=${offset}${state && `&state=${state}`}${place && `&warehouse_id=${place}`}${ids.map((id) => `&product_ids=${id}`).join("")}`);
    const names = await productNames(page.items.map((l) => l.product_id)).catch(() => new Map<number, string>());
    return { ...page, items: page.items.map((l) => ({ ...l, name: names.get(l.product_id) ?? `Produit ${l.product_id}` })) };
  }, 5000, [search, state, place, offset]);
  const show = (value: string) => { setState(value); setOffset(0); setText(""); };
  const s = summary.data;
  return (
    <>
      <Note>{warehouses.error || summary.error}</Note>
      {s && s.lines.out > 0 && state !== "out" && <div className="note bad row between"><span>{s.lines.out === 1 ? "Un produit est en rupture dans un entrepôt." : `${number(s.lines.out)} produits sont en rupture dans un entrepôt.`}</span><button onClick={() => show("out")}>Voir les ruptures</button></div>}
      <div className="kpis">
        <Kpi label="En rupture" value={s ? number(s.lines.out) : "–"} detail="plus rien de disponible" tone={s?.lines.out ? "bad" : "ok"} onClick={() => show("out")} />
        <Kpi label="Stock bas" value={s ? number(s.lines.low) : "–"} detail="sous le seuil d'alerte" onClick={() => show("low")} />
        <Kpi label="Lignes de stock" value={s ? number(s.lines.total) : "–"} detail={s && `${number(s.products)} produits, par entrepôt`} onClick={() => show("")} />
        <Kpi label="Places occupées" value={warehouses.data ? `${number(100 * warehouses.data.reduce((t, w) => t + w.stored_units, 0) / Math.max(1, warehouses.data.reduce((t, w) => t + w.capacity_units, 0)), 1)} %` : "–"} detail="tous les entrepôts" />
      </div>
      {message && <Note tone="ok">{message}</Note>}
      <Card title="Gestion du stock">
        <div className="toolbar">
          <input type="search" value={text} onChange={(e) => { setText(e.target.value); setState(""); setOffset(0); }} placeholder="Produit ou code-barres" aria-label="Rechercher un produit" />
          <select value={state} onChange={(e) => { setState(e.target.value); setOffset(0); }} aria-label="État du stock"><option value="">Tous les états</option><option value="tension">Rupture et stock bas</option><option value="out">En rupture</option><option value="low">Stock bas</option><option value="ok">En stock</option></select>
          <select value={place} onChange={(e) => { setPlace(e.target.value); setOffset(0); }} aria-label="Entrepôt"><option value="">Tous les entrepôts</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{short(w.name)}</option>)}</select>
        </div>
        <Note>{list.error}</Note>
        <div className="scroll"><table>
          <thead><tr><th>Produit</th><th>Entrepôt</th><th className="num">Disponible</th><th className="num">Réservé</th><th className="num">Seuil</th><th>État</th>{edit && <th />}</tr></thead>
          <tbody>{list.data?.items.map((l) => <tr key={`${l.product_id}-${l.warehouse_id}`}><td>{l.name}</td><td>{short(l.warehouse_name)}</td><td className="num"><strong>{number(l.available_quantity)}</strong></td><td className="num">{number(l.reserved_quantity)}</td><td className="num">{number(l.reorder_threshold)}</td><td><Status line={l} /></td>
            {edit && <td className="num"><button onClick={() => setOpen(l)}>Réapprovisionner</button></td>}</tr>)}</tbody>
        </table></div>
        {list.data?.items.length === 0 && <Empty>{state === "out" ? "Aucune rupture." : "Aucun produit."}</Empty>}
        <Pager offset={offset} limit={PAGE} total={list.data?.total ?? 0} onChange={setOffset} />
      </Card>
      <div className="warehouses">{warehouses.data?.map((w) => { const full = w.status === "SATURATION"; return (
        <Card key={w.id}>
          <div className="row between"><strong>{w.name}</strong>{full ? <Pill tone="bad">Presque plein</Pill> : <Pill tone="ok">Normal</Pill>}</div>
          <p className="big">{number(w.fill_rate_pct, 1)} %</p><Progress value={w.fill_rate_pct} tone={full ? "bad" : "info"} />
          <p className="muted">{number(w.stored_units)} unités sur {number(w.capacity_units)}</p>
        </Card>); })}</div>
      {open && <Restock line={open} room={(() => { const w = warehouses.data?.find((x) => x.id === open.warehouse_id); return w ? w.capacity_units - w.stored_units : null; })()} onClose={() => setOpen(null)} onSaved={(t) => { setOpen(null); setMessage(t); void list.refresh(); void summary.refresh(); void warehouses.refresh(); }} />}
    </>
  );
}
