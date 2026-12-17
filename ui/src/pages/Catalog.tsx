import { useState, type FormEvent } from "react";
import { api, graphql } from "../api";
import type { PageProps } from "../App";
import { Empty, euros, Field, messageOf, Modal, Note, number, Pager, Pill, Required, useDebounced, useLive } from "../ui";

type Attributes = Record<string, unknown>;
interface Product { productId: number; barcode: string; name: string; brand: string | null; category: string; subcategory: string | null; priceCents: number; status: "PENDING" | "ACTIVE" | "INACTIVE"; imageUrl: string | null; attributes: Attributes | null }
const FIELDS = "productId barcode name brand category subcategory priceCents status imageUrl attributes";
const PAGE = 24;
export const CATEGORIES: Record<string, [string, string]> = {
  beverages: ["🧃", "Boissons"], "fruits-and-vegetables": ["🥕", "Fruits et légumes"], "milk-and-dairy-products": ["🧀", "Produits laitiers"],
  "cereals-and-potatoes": ["🥖", "Céréales et pain"], "composite-foods": ["🍲", "Plats préparés"], "fat-and-sauces": ["🫒", "Huiles et sauces"],
  "fish-meat-eggs": ["🥚", "Viande, poisson, œufs"], "sugary-snacks": ["🍫", "Produits sucrés"], "salty-snacks": ["🥨", "Produits salés"],
};
interface Stock { product_id: number; available_quantity: number; status: "RUPTURE" | "FAIBLE" | "OK" }
interface Warehouse { id: number; name: string; capacity_units: number; stored_units: number; fill_rate_pct: number }
const category = (id: string) => CATEGORIES[id]?.[1] ?? id;
const ean = () => { const d = Array.from("2" + String(Math.floor(Math.random() * 1e11)).padStart(11, "0"), Number); return d.join("") + ((10 - (d.reduce((s, n, i) => s + n * (i % 2 ? 3 : 1), 0) % 10)) % 10); };

function ProductForm({ product, categories, onClose, onSaved }: { product: Product | null; categories: string[]; onClose: () => void; onSaved: (message: string) => void }) {
  const [form, setForm] = useState({
    name: product?.name ?? "", category: product?.category ?? categories[0] ?? "", brand: product?.brand ?? "", price: product ? (product.priceCents / 100).toFixed(2) : "", stock: "50", warehouse: "", barcode: product?.barcode ?? ean(),
  });
  // Les caractéristiques changent selon le produit : c'est pour cela que le catalogue est dans MongoDB.
  const [pairs, setPairs] = useState<[string, string][]>(() => Object.entries(product?.attributes ?? {}).filter(([, v]) => typeof v !== "object").map(([k, v]) => [k, String(v)]));
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  // L'entrepôt proposé est le moins rempli ; la personne choisit librement.
  const warehouses = useLive(async () => (product ? [] : (await api<{ items: Warehouse[] }>("/v1/warehouses")).items), 30_000);
  const free = (w: Warehouse) => Math.max(0, w.capacity_units - w.stored_units);
  const emptiest = warehouses.data?.reduce<Warehouse | null>((best, w) => (!best || w.fill_rate_pct < best.fill_rate_pct ? w : best), null);
  const chosen = warehouses.data?.find((w) => String(w.id) === form.warehouse) ?? emptiest ?? null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const complex = Object.fromEntries(Object.entries(product?.attributes ?? {}).filter(([, v]) => typeof v === "object"));
    const attributes = { ...complex, ...Object.fromEntries(pairs.filter(([k, v]) => k.trim() && v.trim()).map(([k, v]) => [k.trim(), /^-?\d+([.,]\d+)?$/.test(v) && k !== "quantity" ? Number(v.replace(",", ".")) : v.trim()])) };
    const common = { name: form.name.trim(), category: form.category, brand: form.brand.trim() || null, priceCents: Math.round(Number(form.price.replace(",", ".")) * 100), attributes };
    setBusy(true); setError("");
    try {
      if (product) await graphql("mutation($id: Int!, $input: UpdateProductInput!) { updateProduct(productId: $id, input: $input) { productId } }", { id: product.productId, input: common });
      else {
        const { createProduct: created } = await graphql<{ createProduct: { productId: number } }>("mutation($input: CreateProductInput!) { createProduct(input: $input) { productId } }",
          { input: { ...common, barcode: form.barcode, initialStock: { quantity: Number(form.stock), warehouseId: chosen!.id } } });
        // Le produit attend sa ligne de stock (saga) : on suit son statut quelques secondes.
        for (let n = 0; n < 20; n++) {
          await new Promise((done) => setTimeout(done, 500));
          const { product: now } = await graphql<{ product: { status: string } }>("query($id: Int!) { product(productId: $id) { status } }", { id: created.productId });
          if (now.status === "ACTIVE") return onSaved(`${common.name} est en vente, avec ${form.stock} unités à ${chosen!.name}.`);
          if (now.status === "INACTIVE") throw new Error("Le stock n'a pas pu être créé : le produit a été annulé.");
        }
        return onSaved(`${common.name} est créé. Il sera en vente dès que le service Stock aura répondu.`);
      }
      onSaved(`${common.name} est modifié.`);
    } catch (e) { setError(messageOf(e)); setBusy(false); }
  };
  return (
    <Modal title={product ? "Modifier le produit" : "Nouveau produit"} onClose={onClose}>
      <form onSubmit={submit}>
        <Required />
        <Field label="Nom" required hint="200 caractères au maximum."><input value={form.name} onChange={set("name")} maxLength={200} required autoFocus /></Field>
        <div className="pair"><Field label="Catégorie" required><select value={form.category} onChange={set("category")} required>{categories.map((c) => <option key={c} value={c}>{category(c)}</option>)}</select></Field>
          <Field label="Marque"><input value={form.brand} onChange={set("brand")} maxLength={100} /></Field></div>
        <div className="pair"><Field label="Prix (€)" required hint="Deux chiffres après la virgule au maximum. Exemple : 2,49"><input value={form.price} onChange={set("price")} inputMode="decimal" pattern="\d+([.,]\d{1,2})?" title="Exemple : 2,49" required /></Field>
          {!product && <Field label="Stock initial" required hint="Nombre d'unités déposées dans l'entrepôt. Zéro est possible."><input type="number" min={0} max={chosen ? free(chosen) : undefined} value={form.stock} onChange={set("stock")} required /></Field>}</div>
        {!product && <Field label="Entrepôt" required hint="L'endroit où les unités sont déposées. Le moins rempli est proposé en premier.">
          <select value={chosen?.id ?? ""} onChange={set("warehouse")} required>{warehouses.data?.map((w) => <option key={w.id} value={w.id} disabled={!free(w)}>{w.name} : {number(w.fill_rate_pct, 0)} % plein, {number(free(w))} places</option>)}</select></Field>}
        <Note>{warehouses.error}</Note>
        {!product && <Field label="Code-barres" required hint="De 8 à 14 chiffres, sans espace ni lettre. Le format courant (EAN-13) en a 13." aside={`${form.barcode.length} chiffre${form.barcode.length > 1 ? "s" : ""}${form.barcode.length < 8 ? ", 8 minimum" : ""}`}>
          <input value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value.replace(/\D/g, "").slice(0, 14) })} inputMode="numeric" pattern="\d{8,14}" title="De 8 à 14 chiffres" required /></Field>}
        <fieldset><legend>Caractéristiques (facultatif)</legend>
          {pairs.map(([k, v], n) => <div className="pair" key={n}><input aria-label="Nom de la caractéristique" placeholder="couleur" value={k} onChange={(e) => setPairs(pairs.map((p, i) => (i === n ? [e.target.value, p[1]] : p)))} /><input aria-label="Valeur" placeholder="rouge" value={v} onChange={(e) => setPairs(pairs.map((p, i) => (i === n ? [p[0], e.target.value] : p)))} /></div>)}
          <button type="button" className="link" onClick={() => setPairs([...pairs, ["", ""]])}>Ajouter une caractéristique</button></fieldset>
        <Note>{error}</Note>
        <footer><button type="button" onClick={onClose}>Annuler</button><button className="primary" disabled={busy || (!product && !chosen)}>{busy ? "Enregistrement..." : "Enregistrer"}</button></footer>
      </form>
    </Modal>
  );
}

export function Catalog({ can }: PageProps) {
  const edit = can("admin", "catalog_manager");
  const [text, setText] = useState(""), [kind, setKind] = useState(""), [status, setStatus] = useState("ACTIVE"), [offset, setOffset] = useState(0);
  const [form, setForm] = useState<{ product: Product | null } | null>(null), [removing, setRemoving] = useState<Product | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const search = useDebounced(text);
  const categories = useLive(async () => (await graphql<{ categories: string[] }>("{ categories }")).categories, 300_000);
  const list = useLive(async () => {
    const { products } = await graphql<{ products: { totalCount: number; items: Product[] } }>(`query($f: ProductFilter, $l: Int, $o: Int) { products(filter: $f, limit: $l, offset: $o) { totalCount items { ${FIELDS} } } }`,
      { f: { search: search || null, category: kind || null, status }, l: PAGE, o: offset });
    const ids = products.items.map((p) => p.productId);
    // Le stock vient d'un autre service : s'il est arrêté, le catalogue reste consultable.
    const stock = ids.length ? await api<{ items: Stock[] }>(`/v1/inventory/availability?${ids.map((id) => `product_ids=${id}`).join("&")}`).then((r) => new Map(r.items.map((i) => [i.product_id, i]))).catch(() => null) : new Map<number, Stock>();
    return { ...products, stock };
  }, 15000, [search, kind, status, offset]);
  const act = async (mutation: string, product: Product, done: string) => {
    try { await graphql(`mutation($id: Int!) { ${mutation}(productId: $id)${mutation === "deleteProduct" ? "" : " { productId }"} }`, { id: product.productId }); setMessage({ ok: true, text: `${product.name} ${done}.` }); }
    catch (e) { setMessage({ ok: false, text: messageOf(e) }); }
    void list.refresh();
  };
  const filter = (set: (v: string) => void) => (e: { target: { value: string } }) => { set(e.target.value); setOffset(0); };
  return (
    <>
      <div className="toolbar">
        <input type="search" value={text} onChange={filter(setText)} placeholder="Nom, description ou code-barres" aria-label="Rechercher un produit" />
        <select value={kind} onChange={filter(setKind)} aria-label="Catégorie"><option value="">Toutes les catégories</option>{categories.data?.map((c) => <option key={c} value={c}>{category(c)}</option>)}</select>
        {edit && <select value={status} onChange={filter(setStatus)} aria-label="Statut"><option value="ACTIVE">En vente</option><option value="INACTIVE">Archivés</option><option value="PENDING">En création</option></select>}
        <span className="grow" />
        {edit && <button className="primary" onClick={() => setForm({ product: null })}>Nouveau produit</button>}
      </div>
      <Note>{list.error}</Note>{message && <Note tone={message.ok ? "ok" : "bad"}>{message.text}</Note>}
      {list.data?.stock === null && <Note tone="warn">Le service Stock ne répond pas : les quantités ne sont pas affichées.</Note>}
      <div className="products">{list.data?.items.map((p) => {
        const left = list.data?.stock?.get(p.productId), grade = p.attributes?.nutriscore_grade;
        return (
          <article key={p.productId}>
            <div className="picture" aria-hidden>{p.imageUrl && !p.imageUrl.includes("placehold") ? <img src={p.imageUrl} alt="" loading="lazy" /> : CATEGORIES[p.category]?.[0] ?? "📦"}</div>
            <h3>{p.name}</h3>
            <p className="muted">{[p.brand, category(p.category)].filter(Boolean).join(" · ")}</p>
            <p className="row"><strong>{euros(p.priceCents)}</strong>{typeof grade === "string" && <span className="muted">Nutri-Score {grade.toUpperCase()}</span>}</p>
            <p>{p.status === "PENDING" ? <Pill tone="info">En création</Pill> : p.status === "INACTIVE" ? <Pill tone="mute">Archivé</Pill> : !left ? null : left.status === "RUPTURE" ? <Pill tone="bad">Rupture</Pill> : <Pill tone={left.status === "FAIBLE" ? "warn" : "ok"}>{number(left.available_quantity)} en stock</Pill>}</p>
            {edit && <div className="actions">{p.status === "INACTIVE"
              ? <button onClick={() => act("restoreProduct", p, "est de nouveau en vente")}>Remettre en vente</button>
              : <><button onClick={() => setForm({ product: p })}>Modifier</button><button onClick={() => act("archiveProduct", p, "est archivé")}>Archiver</button></>}
              <button className="danger" onClick={() => setRemoving(p)}>Supprimer</button></div>}
          </article>
        );
      })}</div>
      {list.data?.items.length === 0 && <Empty>Aucun produit trouvé.</Empty>}
      <Pager offset={offset} limit={PAGE} total={list.data?.totalCount ?? 0} onChange={setOffset} />
      {form && <ProductForm product={form.product} categories={categories.data ?? []} onClose={() => setForm(null)} onSaved={(t) => { setForm(null); setMessage({ ok: true, text: t }); void list.refresh(); }} />}
      {removing && <Modal title="Supprimer ce produit ?" onClose={() => setRemoving(null)}>
        <p>{removing.name} sera supprimé définitivement. Un produit déjà commandé ne peut pas être supprimé : archivez-le.</p>
        <footer><button onClick={() => setRemoving(null)}>Annuler</button><button className="danger" onClick={() => { void act("deleteProduct", removing, "est supprimé"); setRemoving(null); }}>Supprimer</button></footer>
      </Modal>}
    </>
  );
}
