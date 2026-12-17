import { useState, type FormEvent } from "react";
import { api, graphql, productNames } from "../api";
import type { PageProps } from "../App";
import { Card, Empty, Field, Kpi, messageOf, Modal, Note, number, Pager, Pill, Progress, Required, useDebounced, useLive } from "../ui";

interface Warehouse { id: number; name: string; capacity_units: number; stored_units: number; available_units: number; reserved_units: number; products: number; fill_rate_pct: number; status: string }
interface Line { warehouse_id: number; available_quantity: number; reserved_quantity: number; reorder_threshold: number }
interface Product { product_id: number; name: string; available_quantity: number; reserved_quantity: number; reorder_threshold: number; status: "RUPTURE" | "FAIBLE" | "OK"; warehouses: Line[] }
interface Summary { products: number; out_of_stock: number; low_stock: number; empty_somewhere: number; units: { stored: number; reserved: number; available: number } }
const PAGE = 20;
const short = (name: string) => name.replace("Entrepôt ", "");
const Status = ({ line }: { line: Product }) => (line.status === "RUPTURE" ? <Pill tone="bad">Rupture</Pill> : line.status === "FAIBLE" ? <Pill tone="warn">Stock bas</Pill> : <Pill tone="ok">En stock</Pill>);

const inWarehouse = (product: Product, id: number) => product.warehouses.find((l) => l.warehouse_id === id);

function Restock({ product, warehouses, onClose, onSaved }: { product: Product; warehouses: Warehouse[]; onClose: () => void; onSaved: (text: string) => void }) {
  const free = (w: Warehouse) => Math.max(0, w.capacity_units - w.stored_units);
  // On propose d'abord l'entrepôt qui a déjà le produit et en manque le plus.
  const [place, setPlace] = useState(() => [...product.warehouses].sort((a, b) => a.available_quantity - b.available_quantity)[0]?.warehouse_id ?? warehouses[0].id);
  const [quantity, setQuantity] = useState(String(Math.max(10, product.reorder_threshold * 3 - product.available_quantity)));
  const [threshold, setThreshold] = useState(String(product.reorder_threshold)), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const warehouse = warehouses.find((w) => w.id === place)!, line = inWarehouse(product, place);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const after = await api<Line>(`/v1/inventory/${product.product_id}/restock`, { method: "POST", body: { warehouse_id: place, quantity: Number(quantity), reorder_threshold: Number(threshold) } });
      onSaved(`${product.name} : ${number(after.available_quantity)} unités disponibles à ${short(warehouse.name)}.`);
    } catch (e) { setError(messageOf(e)); setBusy(false); }
  };
  return (
    <Modal title="Réapprovisionner" onClose={onClose}><form onSubmit={submit}>
      <p><strong>{product.name}</strong><br /><span className="muted">{number(product.available_quantity)} unités disponibles, tous entrepôts confondus</span></p>
      <Required />
      <Field label="Entrepôt" required hint="Vous pouvez choisir un entrepôt où ce produit n'est pas encore."><select value={place} onChange={(e) => setPlace(Number(e.target.value))}>
        {warehouses.map((w) => <option key={w.id} value={w.id} disabled={!free(w)}>{w.name} : {number(inWarehouse(product, w.id)?.available_quantity ?? 0)} ici, {number(free(w))} places libres</option>)}</select></Field>
      <div className="pair">
        <Field label="Unités à ajouter" required hint="Ce que vous recevez. Le nombre est ajouté au stock actuel."><input type="number" min={0} max={free(warehouse)} value={quantity} onChange={(e) => setQuantity(e.target.value)} required autoFocus /></Field>
        <Field label="Seuil d'alerte" required hint="Une alerte part quand il reste ce nombre d'unités ou moins."><input type="number" min={0} value={threshold} onChange={(e) => setThreshold(e.target.value)} required /></Field>
      </div>
      <p className="muted">Disponible à {short(warehouse.name)} après l'ajout : {number((line?.available_quantity ?? 0) + (Number(quantity) || 0))}</p>
      <Note>{error}</Note>
      <footer><button type="button" onClick={onClose}>Annuler</button><button className="primary" disabled={busy}>{busy ? "Enregistrement..." : "Enregistrer"}</button></footer>
    </form></Modal>
  );
}

export function Logistics({ can, search: wanted }: PageProps) {
  const edit = can("admin", "logistics");
  const [text, setText] = useState(wanted), [state, setState] = useState(wanted ? "" : "tension"), [place, setPlace] = useState(""), [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<Product | null>(null), [message, setMessage] = useState("");
  const search = useDebounced(text.trim());
  const warehouses = useLive(async () => (await api<{ items: Warehouse[] }>("/v1/warehouses")).items, 5000);
  const summary = useLive(() => api<Summary>("/v1/inventory/summary"), 5000);
  const list = useLive(async () => {
    let ids: number[] = [];
    if (search) {       // le nom est dans le Catalogue, la quantité dans le Stock
      ids = /^\d{1,7}$/.test(search) ? [Number(search)]
        : (await graphql<{ products: { items: { productId: number }[] } }>("query($s: String) { products(filter: {search: $s}, limit: 100) { items { productId } } }", { s: search })).products.items.map((p) => p.productId);
      if (!ids.length) return { total: 0, items: [] as Product[] };
    }
    const page = await api<{ total: number; items: Product[] }>(`/v1/inventory/products?limit=${PAGE}&offset=${offset}${state && `&state=${state}`}${place && `&warehouse_id=${place}`}${ids.map((id) => `&product_ids=${id}`).join("")}`);
    const names = await productNames(page.items.map((l) => l.product_id)).catch(() => new Map<number, string>());
    return { ...page, items: page.items.map((l) => ({ ...l, name: names.get(l.product_id) ?? `Produit ${l.product_id}` })) };
  }, 5000, [search, state, place, offset]);
  const show = (value: string) => { setState(value); setOffset(0); setText(""); };
  const s = summary.data, places = (warehouses.data ?? []).filter((w) => !place || String(w.id) === place);
  const total = (key: "stored_units" | "capacity_units") => (warehouses.data ?? []).reduce((sum, w) => sum + w[key], 0);
  return (
    <>
      <Note>{warehouses.error || summary.error}</Note>
      {s && s.out_of_stock > 0 && state !== "out" && <div className="note bad row between"><span>{s.out_of_stock === 1 ? "Un produit est en rupture." : `${number(s.out_of_stock)} produits sont en rupture.`}</span><button onClick={() => show("out")}>Voir les ruptures</button></div>}
      <div className="kpis">
        <Kpi label="Produits en rupture" value={s ? number(s.out_of_stock) : "–"} detail="plus rien dans aucun entrepôt" tone={s?.out_of_stock ? "bad" : "ok"} onClick={() => show("out")} />
        <Kpi label="Produits en stock bas" value={s ? number(s.low_stock) : "–"} detail="sous le seuil d'alerte" onClick={() => show("low")} />
        <Kpi label="Unités disponibles" value={s ? number(s.units.available) : "–"} detail={s && `${number(s.products)} produits, ${number(s.units.reserved)} unités réservées`} onClick={() => show("")} />
        <Kpi label="Places occupées" value={warehouses.data ? `${number((100 * total("stored_units")) / Math.max(1, total("capacity_units")), 1)} %` : "–"} detail={warehouses.data && `${number(total("stored_units"))} sur ${number(total("capacity_units"))}`} />
      </div>
      {message && <Note tone="ok">{message}</Note>}
      <Card title="Stock par produit" aside="Total : le même chiffre que dans le catalogue">
        <div className="toolbar">
          <input type="search" value={text} onChange={(e) => { setText(e.target.value); setState(""); setOffset(0); }} placeholder="Produit ou code-barres" aria-label="Rechercher un produit" />
          <select value={state} onChange={(e) => { setState(e.target.value); setOffset(0); }} aria-label="État du stock"><option value="">Tous les états</option><option value="tension">Rupture et stock bas</option><option value="out">En rupture</option><option value="low">Stock bas</option><option value="gap">Vide dans un de ses entrepôts</option><option value="ok">En stock</option></select>
          <select value={place} onChange={(e) => { setPlace(e.target.value); setOffset(0); }} aria-label="Entrepôt"><option value="">Tous les entrepôts</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{short(w.name)}</option>)}</select>
        </div>
        <Note>{list.error}</Note>
        <div className="scroll"><table>
          <thead><tr><th>Produit</th>{places.map((w) => <th key={w.id} className="num">{short(w.name)}</th>)}<th className="num">Total disponible</th><th className="num">Réservé</th><th className="num">Seuil</th><th>État</th>{edit && <th />}</tr></thead>
          <tbody>{list.data?.items.map((p) => <tr key={p.product_id}><td>{p.name}</td>{places.map((w) => { const line = inWarehouse(p, w.id); return <td key={w.id} className="num">{line ? number(line.available_quantity) : <span className="none" title="Ce produit n'est pas dans cet entrepôt">–</span>}</td>; })}
            <td className="num"><strong>{number(p.available_quantity)}</strong></td><td className="num">{number(p.reserved_quantity)}</td><td className="num">{number(p.reorder_threshold)}</td><td><Status line={p} /></td>
            {edit && <td className="num"><button disabled={!warehouses.data} onClick={() => setOpen(p)}>Réapprovisionner</button></td>}</tr>)}</tbody>
        </table></div>
        {list.data?.items.length === 0 && <Empty>{state === "out" ? "Aucune rupture." : "Aucun produit."}</Empty>}
        <Pager offset={offset} limit={PAGE} total={list.data?.total ?? 0} onChange={setOffset} />
      </Card>
      <div className="warehouses">{warehouses.data?.map((w) => { const full = w.status === "SATURATION"; return (
        <Card key={w.id}>
          <div className="row between"><strong>{w.name}</strong>{full ? <Pill tone="bad">Presque plein</Pill> : <Pill tone="ok">Normal</Pill>}</div>
          <p className="big">{number(w.fill_rate_pct, 1)} %</p><Progress value={w.fill_rate_pct} tone={full ? "bad" : "info"} />
          <p className="muted">{number(w.stored_units)} unités sur {number(w.capacity_units)} places, {number(w.products)} produits</p>
        </Card>); })}</div>
      {open && <Restock product={open} warehouses={warehouses.data ?? []} onClose={() => setOpen(null)} onSaved={(t) => { setOpen(null); setMessage(t); void list.refresh(); void summary.refresh(); void warehouses.refresh(); }} />}
    </>
  );
}
