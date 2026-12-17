import { useEffect, useRef, useState } from "react";
import { api, ApiError, graphql } from "../api";
import type { PageProps } from "../App";
import { Card, dateTime, Empty, euros, messageOf, Modal, Note, number, Pager, Pill, useDebounced, useLive, type Tone } from "../ui";

interface Order { id: number; reference: string; status: string; total_cents: number; created_at: string; customer_name: string; items_count: number; failure_reason: string | null }
interface Detail extends Order { items: { product_id: number; product_name: string; quantity: number; unit_price_cents: number }[]; saga: { step: string; outcome: string; detail: string | null; at: string }[] }
interface Product { productId: number; name: string; priceCents: number }
interface Breakers { circuit_breakers: { dependency: string; state: string }[] }

const STATUS: Record<string, [Tone, string]> = {
  PENDING: ["info", "En cours"], PAID: ["ok", "Payée"], PREPARING: ["info", "En préparation"], DELIVERED: ["ok", "Livrée"],
  PAYMENT_FAILED: ["bad", "Paiement refusé"], CANCELLED: ["mute", "Annulée"],
};
const REASONS: Record<string, string> = {
  AMOUNT_LIMIT_EXCEEDED_200_EUR: "Montant au-dessus de 200 €", SIMULATION_REFUSED: "Carte refusée", INSUFFICIENT_STOCK: "Stock insuffisant",
  STOCK_UNAVAILABLE: "Service Stock arrêté", PAYMENT_UNAVAILABLE: "Service Paiement arrêté",
};
const PAGE = 20;
const Status = ({ value }: { value: string }) => <Pill tone={STATUS[value]?.[0] ?? "mute"}>{STATUS[value]?.[1] ?? value}</Pill>;
const PRODUCTS = "query($f: ProductFilter, $l: Int, $o: Int) { products(filter: $f, limit: $l, offset: $o) { totalCount items { productId name priceCents } } }";
const place = (items: { product_id: number; quantity: number }[], customer?: number) =>
  api<Detail>("/v1/orders", { method: "POST", body: { items, customer_id: customer }, headers: { "Idempotency-Key": crypto.randomUUID() }, timeout: 40_000 });

function OrderDetail({ id, onClose, onChange, canMove }: { id: number; onClose: () => void; onChange: () => void; canMove: boolean }) {
  const { data: order, error, refresh } = useLive(() => api<Detail>(`/v1/orders/${id}`), 4000, [id]);
  const [problem, setProblem] = useState("");
  const next = order?.status === "PAID" ? "PREPARING" : order?.status === "PREPARING" ? "DELIVERED" : null;
  const advance = async () => {
    try { await api(`/v1/orders/${id}/status`, { method: "PATCH", body: { status: next } }); await refresh(); onChange(); } catch (e) { setProblem(messageOf(e)); }
  };
  return (
    <Modal title={order ? `${order.reference} · ${order.customer_name}` : "Commande"} onClose={onClose} wide>
      <Note>{error || problem}</Note>
      {order && <>
        <p className="row"><Status value={order.status} />{order.failure_reason && <span>{REASONS[order.failure_reason] ?? order.failure_reason}</span>}<span className="muted">{dateTime(order.created_at)}</span></p>
        <table><thead><tr><th>Produit</th><th className="num">Quantité</th><th className="num">Prix</th></tr></thead>
          <tbody>{order.items.map((i) => <tr key={i.product_id}><td>{i.product_name}</td><td className="num">{i.quantity}</td><td className="num">{euros(i.quantity * i.unit_price_cents)}</td></tr>)}
            <tr className="total"><td colSpan={2}>Total</td><td className="num">{euros(order.total_cents)}</td></tr></tbody></table>
        {order.saga.length > 0 && <><h3>Étapes</h3><ol className="saga">{order.saga.map((s, n) => <li key={n} className={s.outcome === "OK" ? "ok" : s.outcome === "FAILED" ? "bad" : "warn"}>
          <strong>{s.step}</strong><span>{s.outcome === "OK" ? "Réussi" : s.outcome === "FAILED" ? "Échec" : "Annulé"}{s.detail && ` : ${REASONS[s.detail] ?? s.detail}`}</span></li>)}</ol></>}
        {canMove && next && <footer><button className="primary" onClick={advance}>{next === "PREPARING" ? "Mettre en préparation" : "Marquer comme livrée"}</button></footer>}
      </>}
    </Modal>
  );
}

function NewOrder({ admin, onClose, onDone }: { admin: boolean; onClose: () => void; onDone: (id: number) => void }) {
  const [customerText, setCustomerText] = useState(""), [customer, setCustomer] = useState<{ id: number; name: string } | null>(null);
  const [text, setText] = useState(""), [cart, setCart] = useState<(Product & { quantity: number })[]>([]);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const lateCustomer = useDebounced(customerText), late = useDebounced(text);
  const customers = useLive(async () => (admin && !customer && lateCustomer.length > 1 ? (await api<{ items: { id: number; name: string }[] }>(`/v1/customers?search=${encodeURIComponent(lateCustomer)}`)).items : []), 600_000, [lateCustomer, customer]);
  const products = useLive(async () => (late.length > 1 ? (await graphql<{ products: { items: Product[] } }>(PRODUCTS, { f: { search: late }, l: 6, o: 0 })).products.items : []), 600_000, [late]);
  const add = (p: Product) => { setCart((c) => (c.some((x) => x.productId === p.productId) ? c : [...c, { ...p, quantity: 1 }])); setText(""); };
  const total = cart.reduce((sum, p) => sum + p.quantity * p.priceCents, 0);
  const submit = async () => {
    setBusy(true); setError("");
    try { onDone((await place(cart.map((p) => ({ product_id: p.productId, quantity: p.quantity })), customer?.id)).id); }
    catch (e) { setError(messageOf(e)); setBusy(false); if (e instanceof ApiError && typeof e.body.order_id === "number") onDone(e.body.order_id); }
  };
  return (
    <Modal title="Nouvelle commande" onClose={onClose} wide>
      {admin && (customer ? <p className="row">Client : <strong>{customer.name}</strong><button className="link" onClick={() => setCustomer(null)}>Changer</button></p> :
        <label>Client<input value={customerText} onChange={(e) => setCustomerText(e.target.value)} placeholder="Nom du client" autoFocus />
          <span className="choices">{customers.data?.map((c) => <button key={c.id} onClick={() => setCustomer(c)}>{c.name}<small>n° {c.id}</small></button>)}</span></label>)}
      <label>Ajouter un produit<input value={text} onChange={(e) => setText(e.target.value)} placeholder="Nom ou code-barres" />
        <span className="choices">{products.data?.map((p) => <button key={p.productId} onClick={() => add(p)}>{p.name}<small>{euros(p.priceCents)}</small></button>)}</span></label>
      {cart.length > 0 && <table><tbody>{cart.map((p) => <tr key={p.productId}><td>{p.name}</td>
        <td className="num"><input className="qty" type="number" min={1} max={1000} value={p.quantity} aria-label={`Quantité de ${p.name}`} onChange={(e) => setCart(cart.map((x) => (x === p ? { ...x, quantity: Math.max(1, Math.min(1000, Number(e.target.value) || 1)) } : x)))} /></td>
        <td className="num">{euros(p.quantity * p.priceCents)}</td><td className="num"><button className="icon" aria-label={`Retirer ${p.name}`} onClick={() => setCart(cart.filter((x) => x !== p))}>×</button></td></tr>)}
        <tr className="total"><td colSpan={2}>Total</td><td className="num">{euros(total)}</td><td /></tr></tbody></table>}
      {total > 20_000 && <Note tone="warn">Au-dessus de 200 €, le paiement sera refusé et le stock rendu.</Note>}
      <Note>{error}</Note>
      <footer><button onClick={onClose}>Annuler</button><button className="primary" disabled={busy || !cart.length || (admin && !customer)} onClick={submit}>{busy ? "Envoi..." : "Commander"}</button></footer>
    </Modal>
  );
}

/** Envoie de vraies commandes par l'API, une par seconde environ, pour voir la plateforme vivre. */
function useSimulation(onOrder: () => void) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState({ paid: 0, refused: 0 });
  const callback = useRef(onOrder);
  callback.current = onOrder;
  useEffect(() => {
    if (!running) return;
    let active = true;
    setResult({ paid: 0, refused: 0 });
    (async () => {
      const pool = (await graphql<{ products: { items: Product[] } }>(PRODUCTS, { f: {}, l: 100, o: Math.floor(Math.random() * 40) * 100 })).products.items;
      for (let n = 1; active && n <= 120; n++) {
        const picked = [...pool].sort(() => Math.random() - 0.5).slice(0, 1 + Math.floor(Math.random() * 4));
        const items = picked.map((p) => ({ product_id: p.productId, quantity: n % 12 === 0 ? 25 : 1 + Math.floor(Math.random() * 3) }));
        try { const order = await place(items, 1 + Math.floor(Math.random() * 5000)); const ok = order.status === "PAID"; setResult((r) => ({ paid: r.paid + (ok ? 1 : 0), refused: r.refused + (ok ? 0 : 1) })); }
        catch { setResult((r) => ({ ...r, refused: r.refused + 1 })); }
        callback.current();
        await new Promise((done) => setTimeout(done, 700));
      }
    })().catch(() => undefined).finally(() => { if (active) setRunning(false); });
    return () => { active = false; };
  }, [running]);
  return { running, result, toggle: () => setRunning((r) => !r) };
}

export function Orders({ can, roles }: PageProps) {
  const customer = !can("admin", "analyst", "logistics");
  const [status, setStatus] = useState(""), [text, setText] = useState(""), [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<number | null>(null), [creating, setCreating] = useState(false);
  const search = useDebounced(text);
  const list = useLive(() => api<{ total: number; items: Order[] }>(`/v1/orders?limit=${PAGE}&offset=${offset}${status && `&status=${status}`}${search && `&search=${encodeURIComponent(search)}`}`), 4000, [status, search, offset]);
  const health = useLive(async () => (can("admin", "analyst") ? api<Breakers>("/v1/platform/health") : null), 5000, [roles]);
  const simulation = useSimulation(list.refresh);
  const opened = health.data?.circuit_breakers.filter((b) => b.state !== "FERMÉ") ?? [];
  const NAMES: Record<string, string> = { inventory: "Stock", payment: "Paiement", catalog: "Catalogue", auth: "Authentification" };
  return (
    <>
      {opened.map((b) => <Note key={b.dependency} tone={b.state === "OUVERT" ? "bad" : "warn"}>{b.state === "OUVERT" ? `Le service ${NAMES[b.dependency] ?? b.dependency} ne répond plus : les commandes sont refusées tout de suite, sans attendre.` : `Le service ${NAMES[b.dependency] ?? b.dependency} est en test avant de reprendre.`}</Note>)}
      <div className="toolbar">
        <input type="search" value={text} onChange={(e) => { setText(e.target.value); setOffset(0); }} placeholder={customer ? "Numéro de commande" : "Client ou CMD-000042"} aria-label="Rechercher une commande" />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }} aria-label="Statut"><option value="">Tous les statuts</option>{Object.entries(STATUS).map(([k, [, label]]) => <option key={k} value={k}>{label}</option>)}</select>
        <span className="grow" />
        {can("admin") && <button onClick={simulation.toggle}>{simulation.running ? `Arrêter (${simulation.result.paid} payées, ${simulation.result.refused} refusées)` : "Simuler des ventes"}</button>}
        {can("admin", "customer") && <button className="primary" onClick={() => setCreating(true)}>Nouvelle commande</button>}
      </div>
      <Note>{list.error}</Note>
      <Card>
        <div className="scroll"><table className="click">
          <thead><tr><th>Référence</th><th>Client</th><th className="num">Articles</th><th className="num">Montant</th><th>Date</th><th>Statut</th></tr></thead>
          <tbody>{list.data?.items.map((o) => <tr key={o.id} onClick={() => setOpen(o.id)}><td><button className="link mono" onClick={() => setOpen(o.id)}>{o.reference}</button></td><td>{o.customer_name ?? "–"}</td><td className="num">{number(o.items_count)}</td><td className="num">{euros(o.total_cents)}</td><td>{dateTime(o.created_at)}</td><td><Status value={o.status} /></td></tr>)}</tbody>
        </table></div>
        {list.data?.items.length === 0 && <Empty>Aucune commande.</Empty>}
        <Pager offset={offset} limit={PAGE} total={list.data?.total ?? 0} onChange={setOffset} />
      </Card>
      {open !== null && <OrderDetail id={open} onClose={() => setOpen(null)} onChange={list.refresh} canMove={can("admin", "logistics")} />}
      {creating && <NewOrder admin={can("admin")} onClose={() => setCreating(false)} onDone={(id) => { setCreating(false); setOpen(id); void list.refresh(); }} />}
    </>
  );
}
