import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { graphqlClient } from '../api/graphqlClient';
import { UserRole } from '../components/common/AppShell';

interface CatalogProduct {
  productId: number;
  barcode: string;
  name: string;
  brand?: string | null;
  category?: string | null;
  imageUrl?: string | null;
  price: number;
  quantity: number;
  status: 'active' | 'inactive' | string;
}

const formatEur = (priceEur: number) =>
  priceEur.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

const LIST_PRODUCTS_QUERY = `
  query GetCatalogProducts($search: String, $limit: Int!) {
    products(search: $search, limit: $limit) {
      productId
      barcode
      name
      brand
      category
      imageUrl
      price
      quantity
      status
    }
  }
`;

const CREATE_PRODUCT_MUTATION = `
  mutation CreateProduct($product: ProductInput!) {
    createProduct(product: $product) {
      productId
      barcode
      name
      brand
      category
      price
      quantity
      status
    }
  }
`;

const UPDATE_PRODUCT_MUTATION = `
  mutation UpdateProduct($productId: Int!, $product: ProductUpdateInput!) {
    updateProduct(productId: $productId, product: $product) {
      productId
      barcode
      name
      brand
      category
      price
      quantity
      status
    }
  }
`;

const ARCHIVE_PRODUCT_MUTATION = `
  mutation ArchiveProduct($productId: Int!) {
    archiveProduct(productId: $productId) {
      productId
      status
    }
  }
`;

const DELETE_PRODUCT_MUTATION = `
  mutation DeleteProduct($productId: Int!) {
    deleteProduct(productId: $productId)
  }
`;

function buildQrMatrix(seed: string): boolean[] {
  const size = 9;
  const cells: boolean[] = [];
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const isCorner =
        (r < 3 && c < 3) ||
        (r < 3 && c >= size - 3) ||
        (r >= size - 3 && c < 3);
      if (isCorner) {
        const inner =
          (r === 1 && c === 1) ||
          (r === 1 && c === size - 2) ||
          (r >= size - 2 && c === 1 && r === size - 2);
        const border =
          r === 0 || r === 2 || c === 0 || c === 2 ||
          r === size - 1 || r === size - 3 || c === size - 1 || c === size - 3;
        cells.push(inner || border);
      } else {
        hash ^= r * 31 + c * 17;
        hash = Math.imul(hash, 16777619);
        cells.push((hash >>> 0) % 2 === 0);
      }
    }
  }
  return cells;
}

export const CatalogPage: React.FC<{ userRole?: UserRole | null }> = ({
  userRole = null,
}) => {
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [conflictProduct, setConflictProduct] = useState<CatalogProduct | null>(
    null
  );
  const [qrProduct, setQrProduct] = useState<CatalogProduct | null>(null);
  const [formModal, setFormModal] = useState<'create' | CatalogProduct | null>(
    null
  );

  const [formName, setFormName] = useState('');
  const [formBarcode, setFormBarcode] = useState('');
  const [formBrand, setFormBrand] = useState('');
  const [formCategory, setFormCategory] = useState('Fromagerie & Crémerie');
  const [formPriceEur, setFormPriceEur] = useState('14.90');
  const [formQuantity, setFormQuantity] = useState('25');
  const [submitting, setSubmitting] = useState(false);

  const canWrite = userRole === 'admin' || userRole === 'catalog_manager';

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const data = await graphqlClient.request<{ products: CatalogProduct[] }>(
        LIST_PRODUCTS_QUERY,
        {
          search: search.trim() || null,
          limit: 100,
        }
      );
      setProducts(data.products ?? []);
    } catch (err: any) {
      setErrorBanner(
        err?.code === 'FORBIDDEN' || err?.status === 403
          ? 'Accès refusé (403 FORBIDDEN) par le service Catalogue GraphQL.'
          : err?.message || 'Impossible de charger le catalogue via /v1/graphql.'
      );
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const openCreateModal = () => {
    setFormName('');
    setFormBarcode('');
    setFormBrand('');
    setFormCategory('Fromagerie & Crémerie');
    setFormPriceEur('14.90');
    setFormQuantity('25');
    setFormModal('create');
  };

  const openEditModal = (p: CatalogProduct) => {
    setFormName(p.name);
    setFormBarcode(p.barcode);
    setFormBrand(p.brand ?? '');
    setFormCategory(p.category ?? 'Fromagerie & Crémerie');
    setFormPriceEur(p.price.toFixed(2));
    setFormQuantity(String(p.quantity));
    setFormModal(p);
  };

  const handleSubmitProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const priceCents = Math.round(
      parseFloat(formPriceEur.replace(',', '.')) * 100
    );
    const quantity = Math.max(0, parseInt(formQuantity, 10) || 0);
    if (!(priceCents > 0)) {
      setErrorBanner('Le prix unitaire doit être strictement supérieur à 0 €.');
      return;
    }
    setSubmitting(true);
    setErrorBanner(null);
    try {
      if (formModal === 'create') {
        await graphqlClient.request(CREATE_PRODUCT_MUTATION, {
          product: {
            name: formName.trim(),
            barcode: formBarcode.trim(),
            brand: formBrand.trim() || null,
            category: formCategory,
            priceCents,
            quantity,
          },
        });
      } else if (formModal) {
        await graphqlClient.request(UPDATE_PRODUCT_MUTATION, {
          productId: formModal.productId,
          product: {
            name: formName.trim(),
            barcode: formBarcode.trim(),
            brand: formBrand.trim() || null,
            category: formCategory,
            priceCents,
            quantity,
          },
        });
      }
      setFormModal(null);
      await loadProducts();
    } catch (err: any) {
      setErrorBanner(
        err?.code === 'FORBIDDEN' || err?.status === 403
          ? 'Mutation refusée (403 FORBIDDEN) : rôle admin ou catalog_manager requis.'
          : err?.code === 'CONFLICT' || err?.status === 409
          ? 'Conflit (409) : ce code-barres EAN existe déjà dans MongoDB.'
          : err?.message || 'Erreur lors de la sauvegarde du produit.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleArchive = async (product: CatalogProduct) => {
    setErrorBanner(null);
    setConflictProduct(null);
    try {
      if (product.status === 'active') {
        await graphqlClient.request(ARCHIVE_PRODUCT_MUTATION, {
          productId: product.productId,
        });
      } else {
        await graphqlClient.request(UPDATE_PRODUCT_MUTATION, {
          productId: product.productId,
          product: { status: 'active' },
        });
      }
      await loadProducts();
    } catch (err: any) {
      setErrorBanner(
        err?.code === 'FORBIDDEN' || err?.status === 403
          ? 'Accès refusé (403 FORBIDDEN) : impossible de modifier le statut.'
          : err?.message || "Erreur lors de l'archivage du produit."
      );
    }
  };

  const handleDelete = async (product: CatalogProduct) => {
    setErrorBanner(null);
    setConflictProduct(null);
    try {
      await graphqlClient.request(DELETE_PRODUCT_MUTATION, {
        productId: product.productId,
      });
      await loadProducts();
    } catch (err: any) {
      if (err?.status === 409 || err?.code === 'CONFLICT') {
        setConflictProduct(product);
        setErrorBanner(
          `Conflit d'intégrité (409 Conflict) : "${product.name}" figure déjà dans des commandes. Archivez-le (status = inactive).`
        );
      } else if (err?.code === 'FORBIDDEN' || err?.status === 403) {
        setErrorBanner(
          'Accès refusé (403 FORBIDDEN) : suppression interdite pour votre rôle RBAC.'
        );
      } else {
        setErrorBanner(err?.message || 'Erreur lors de la suppression.');
      }
    }
  };

  const categories = useMemo(
    () =>
      Array.from(
        new Set(
          products.map((p) => p.category?.trim()).filter(Boolean) as string[]
        )
      ).sort((a, b) => a.localeCompare(b, 'fr')),
    [products]
  );

  const displayed = useMemo(
    () =>
      products.filter((p) => {
        if (!includeInactive && p.status === 'inactive') return false;
        if (category && p.category !== category) return false;
        return true;
      }),
    [products, includeInactive, category]
  );

  const handleExportCsv = () => {
    const header =
      'productId,barcode,name,brand,category,price_eur,quantity,status\n';
    const rows = displayed
      .map(
        (p) =>
          `${p.productId},"${p.barcode}","${p.name.replace(/"/g, '""')}","${
            p.brand ?? ''
          }","${p.category ?? ''}",${p.price.toFixed(2)},${p.quantity},${p.status}`
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'catalogue-market.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="mb-1.5 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#98A2B3]">
            <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
            Catalogue HCTP · cluster-food-eu-west-3
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#172033]">
            Catalogue produits alimentaires
          </h1>
          <p className="mt-1 text-sm text-[#667085]">
            Store documentaire MongoDB · CRUD via API GraphQL Strawberry (/v1/graphql)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="rounded-xl border border-[#E7EAF0] bg-white px-3.5 py-2 text-right shadow-card">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#98A2B3]">
              Total références
            </div>
            <div className="font-mono text-lg font-bold text-[#172033]">
              {displayed.length} SKU
            </div>
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={displayed.length === 0}
            className="rounded-xl border border-[#E7EAF0] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#344054] shadow-card transition hover:bg-[#F8FAFC] disabled:opacity-50"
          >
            Export CSV
          </button>
          {canWrite ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="rounded-xl bg-[#2563EB] px-4 py-2.5 text-xs font-semibold text-white shadow-sm shadow-blue-200 transition hover:bg-[#1749B2]"
            >
              + Nouveau produit
            </button>
          ) : (
            <span className="rounded-xl border border-[#E7EAF0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold text-[#667085]">
              Lecture seule (403)
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#E7EAF0] bg-white p-4 shadow-card">
        <input
          type="search"
          placeholder="Rechercher par nom ou code-barres EAN..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="field min-w-[230px] flex-1"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="field"
        >
          <option value="">Toutes catégories</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-xs font-medium text-[#374151]">
          <input
            type="checkbox"
            checked={includeInactive}
            onChange={(e) => setIncludeInactive(e.target.checked)}
          />
          Voir archivés (status = inactive)
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FDE2C5] bg-[#FFFAF5] px-4 py-3 text-xs leading-relaxed text-[#9A3412]">
        <span>
          <strong>Règle d'intégrité :</strong> un produit déjà commandé ne peut
          pas être supprimé (erreur HTTP 409 Conflict), il doit être archivé (
          <code>status = inactive</code>).
        </span>
        <span className="rounded-md bg-[#FFF0DB] px-2 py-0.5 font-mono text-[10px] font-semibold">
          KAFKA EVENT BUS ENFORCED
        </span>
      </div>

      {errorBanner && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
          <span>{errorBanner}</span>
          <div className="flex items-center gap-2">
            {conflictProduct && canWrite && (
              <button
                type="button"
                onClick={() => handleToggleArchive(conflictProduct)}
                className="rounded-lg bg-[#B42318] px-3 py-1 font-semibold text-white"
              >
                Archiver maintenant
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setErrorBanner(null);
                setConflictProduct(null);
              }}
              className="font-semibold underline"
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="h-64 animate-pulse rounded-2xl border border-[#E7EAF0] bg-white p-4 shadow-card"
            />
          ))}
        </div>
      ) : displayed.length === 0 ? (
        <div className="rounded-2xl border border-[#E7EAF0] bg-white p-10 text-center text-sm text-[#667085] shadow-card">
          Aucun produit trouvé pour ces critères.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {displayed.map((p) => {
            const isArchived = p.status === 'inactive';
            return (
              <article
                key={p.productId}
                className={`product-card flex flex-col justify-between rounded-2xl border border-[#E7EAF0] bg-white p-4 shadow-card ${
                  isArchived ? 'opacity-65' : ''
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-[#EEF4FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#2459C4]">
                      {p.category || 'Alimentaire'}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        isArchived
                          ? 'bg-[#FEE2E2] text-[#B91C1C]'
                          : 'bg-[#ECFDF3] text-[#027A48]'
                      }`}
                    >
                      {isArchived ? 'Archivé' : 'Actif'}
                    </span>
                  </div>

                  {p.imageUrl ? (
                    <img
                      src={p.imageUrl}
                      alt={p.name}
                      className="mt-3 h-32 w-full rounded-xl bg-[#F4F6FA] object-cover"
                    />
                  ) : (
                    <div className="mt-3 flex h-32 w-full items-center justify-center rounded-xl bg-[#F4F6FA] text-xs font-medium text-[#98A2B3]">
                      {p.brand || p.category || 'Produit alimentaire'}
                    </div>
                  )}

                  <h2 className="mt-3 line-clamp-2 text-base font-semibold text-[#172033]">
                    {p.name}
                  </h2>
                  <p className="mt-1 text-xs text-[#667085]">
                    #{p.productId} · EAN{' '}
                    <span className="font-mono">{p.barcode}</span>
                  </p>
                </div>

                <div className="mt-4 border-t border-[#F1F2F4] pt-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-[#98A2B3]">
                        Prix unitaire TTC
                      </div>
                      <span className="font-mono text-lg font-bold text-[#172033]">
                        {formatEur(p.price)}
                      </span>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] font-semibold uppercase text-[#98A2B3]">
                        Disponibilité
                      </div>
                      <span
                        className={`font-mono text-xs font-semibold ${
                          p.quantity <= 10 ? 'text-[#B42318]' : 'text-[#027A48]'
                        }`}
                      >
                        Stock {p.quantity}
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setQrProduct(p)}
                      className="rounded-lg border border-[#E2E4E9] px-2.5 py-1.5 text-xs font-medium text-[#172033] hover:bg-[#F9FAFB]"
                    >
                      QR Nutri
                    </button>
                    {canWrite && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(p)}
                          className="rounded-lg border border-[#E2E4E9] px-2.5 py-1.5 text-xs font-medium text-[#344054] hover:bg-[#F9FAFB]"
                        >
                          Modifier
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(p)}
                          className="rounded-lg border border-[#E2E4E9] px-2.5 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#F9FAFB]"
                        >
                          {isArchived ? 'Réactiver' : 'Archiver'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(p)}
                          className="rounded-lg border border-[#FECACA] px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                        >
                          Supprimer
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {qrProduct && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#027A48]">
                  Open Food Facts · Code EAN
                </div>
                <h3 className="mt-1 text-lg font-semibold text-[#172033]">
                  Fiche Produit &amp; QR Code
                </h3>
                <p className="font-mono text-xs text-[#667085]">
                  {qrProduct.name} · EAN {qrProduct.barcode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQrProduct(null)}
                className="rounded-lg px-2 py-1 text-sm text-[#667085] hover:bg-[#F2F4F7]"
              >
                ✕
              </button>
            </div>

            <div className="mt-5 flex flex-col items-center rounded-2xl border border-[#E7EAF0] bg-[#F8FAFC] p-5">
              <div
                className="grid grid-cols-9 gap-1 rounded-xl bg-white p-3 shadow-sm"
                aria-label={`QR Code EAN ${qrProduct.barcode}`}
              >
                {buildQrMatrix(qrProduct.barcode).map((filled, idx) => (
                  <span
                    key={idx}
                    className={`h-3 w-3 rounded-[2px] ${
                      filled ? 'bg-[#111827]' : 'bg-transparent'
                    }`}
                  />
                ))}
              </div>
              <span className="mt-3 font-mono text-xs font-semibold text-[#344054]">
                EAN-13 : {qrProduct.barcode}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-[#E7EAF0] p-4 text-xs">
              <div>
                <div className="text-[#98A2B3]">Marque</div>
                <div className="mt-0.5 font-semibold text-[#172033]">
                  {qrProduct.brand || 'Non renseignée'}
                </div>
              </div>
              <div>
                <div className="text-[#98A2B3]">Rayon</div>
                <div className="mt-0.5 font-semibold text-[#172033]">
                  {qrProduct.category || 'Alimentaire'}
                </div>
              </div>
              <div>
                <div className="text-[#98A2B3]">Prix unitaire</div>
                <div className="mt-0.5 font-mono font-semibold text-[#172033]">
                  {formatEur(qrProduct.price)}
                </div>
              </div>
              <div>
                <div className="text-[#98A2B3]">Stock catalogue</div>
                <div className="mt-0.5 font-mono font-semibold text-[#172033]">
                  {qrProduct.quantity} unités
                </div>
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setQrProduct(null)}
                className="rounded-xl bg-[#111827] px-4 py-2 text-xs font-semibold text-white"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}



      {formModal && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmitProduct}
            className="w-full max-w-md space-y-3.5 rounded-2xl bg-white p-6 shadow-xl"
          >
            <h3 className="text-lg font-semibold text-[#172033]">
              {formModal === 'create'
                ? 'Nouveau produit (createProduct)'
                : `Modifier #${formModal.productId} (updateProduct)`}
            </h3>
            <div>
              <label className="mb-1 block text-xs font-semibold">Nom *</label>
              <input
                required
                minLength={3}
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                className="field w-full"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  Code-barres EAN *
                </label>
                <input
                  required
                  value={formBarcode}
                  onChange={(e) => setFormBarcode(e.target.value)}
                  className="field w-full font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">Marque</label>
                <input
                  value={formBrand}
                  onChange={(e) => setFormBrand(e.target.value)}
                  className="field w-full"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  Prix (€) *
                </label>
                <input
                  required
                  value={formPriceEur}
                  onChange={(e) => setFormPriceEur(e.target.value)}
                  className="field w-full font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  Stock initial
                </label>
                <input
                  type="number"
                  min={0}
                  value={formQuantity}
                  onChange={(e) => setFormQuantity(e.target.value)}
                  className="field w-full font-mono"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">Rayon</label>
              <select
                value={formCategory}
                onChange={(e) => setFormCategory(e.target.value)}
                className="field w-full"
              >
                <option>Fromagerie &amp; Crémerie</option>
                <option>Fruits &amp; Maraîchage</option>
                <option>Épicerie Salée</option>
                <option>Boissons &amp; Caves</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormModal(null)}
                className="rounded-xl border border-[#E2E4E9] px-4 py-2 text-xs font-medium"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {submitting
                  ? 'Enregistrement...'
                  : formModal === 'create'
                  ? 'Créer le produit'
                  : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};