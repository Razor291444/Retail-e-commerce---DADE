import React, { useCallback, useEffect, useState } from 'react';
import { graphqlClient } from '../api/graphqlClient';
import { UserRole } from '../components/common/AppShell';

interface TerroirTier {
  minQty: number;
  unitPriceCents: number;
}

interface CatalogProduct {
  productId: number;
  barcode: string;
  name: string;
  category: string;
  priceCents: number;
  status: 'active' | 'inactive';
  nutriscore?: 'A' | 'B' | 'C' | 'D' | 'E';
  allergens?: string[];
  nutrition100g?: {
    energyKcal: number;
    fatG: number;
    saturatedFatG: number;
    carbsG: number;
    sugarsG: number;
    proteinsG: number;
    saltG: number;
  };
  terroirB2b?: {
    isB2bLocal: boolean;
    producerName?: string;
    department?: string;
    tiers?: TerroirTier[];
  };
}

const NUTRI_STYLES: Record<string, string> = {
  A: 'bg-[#038141] text-white',
  B: 'bg-[#85BB2F] text-white',
  C: 'bg-[#FECB02] text-[#111827]',
  D: 'bg-[#EE8100] text-white',
  E: 'bg-[#E63E11] text-white',
};

const formatEur = (cents: number) =>
  (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

const LIST_PRODUCTS_QUERY = `
  query GetCatalogProducts($search: String, $category: String, $includeInactive: Boolean) {
    products(search: $search, category: $category, includeInactive: $includeInactive) {
      productId
      barcode
      name
      category
      priceCents
      status
      nutriscore
      allergens
      nutrition100g {
        energyKcal
        fatG
        saturatedFatG
        carbsG
        sugarsG
        proteinsG
        saltG
      }
      terroirB2b {
        isB2bLocal
        producerName
        department
        tiers {
          minQty
          unitPriceCents
        }
      }
    }
  }
`;

const CREATE_PRODUCT_MUTATION = `
  mutation CreateProduct($input: ProductCreateInput!) {
    createProduct(input: $input) {
      productId
      name
      priceCents
      status
    }
  }
`;

const ARCHIVE_PRODUCT_MUTATION = `
  mutation ArchiveProduct($productId: Int!, $status: String!) {
    updateProductStatus(productId: $productId, status: $status) {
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

export const CatalogPage: React.FC<{ userRole?: UserRole | null }> = ({
  userRole = null,
}) => {
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [onlyB2b, setOnlyB2b] = useState(false);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [qrProduct, setQrProduct] = useState<CatalogProduct | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const [formName, setFormName] = useState('');
  const [formBarcode, setFormBarcode] = useState('');
  const [formCategory, setFormCategory] = useState('Fromagerie & Crémerie');
  const [formPriceEur, setFormPriceEur] = useState('14.90');
  const [formNutri, setFormNutri] = useState<'A' | 'B' | 'C' | 'D' | 'E'>('A');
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
          category: category || null,
          includeInactive,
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
  }, [search, category, includeInactive]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const priceCents = Math.round(parseFloat(formPriceEur.replace(',', '.')) * 100);
    if (!(priceCents > 0)) {
      setErrorBanner('Le prix unitaire doit être strictement supérieur à 0 €.');
      return;
    }
    setSubmitting(true);
    setErrorBanner(null);
    try {
      await graphqlClient.request(CREATE_PRODUCT_MUTATION, {
        input: {
          name: formName.trim(),
          barcode: formBarcode.trim(),
          category: formCategory,
          priceCents,
          nutriscore: formNutri,
        },
      });
      setCreateOpen(false);
      setFormName('');
      setFormBarcode('');
      await loadProducts();
    } catch (err: any) {
      setErrorBanner(
        err?.code === 'FORBIDDEN' || err?.status === 403
          ? 'Mutation refusée (403 FORBIDDEN) : rôle admin ou catalog_manager requis.'
          : err?.message || 'Erreur lors de la création du produit.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleArchive = async (product: CatalogProduct) => {
    const nextStatus = product.status === 'active' ? 'inactive' : 'active';
    setErrorBanner(null);
    try {
      await graphqlClient.request(ARCHIVE_PRODUCT_MUTATION, {
        productId: product.productId,
        status: nextStatus,
      });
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
    try {
      await graphqlClient.request(DELETE_PRODUCT_MUTATION, {
        productId: product.productId,
      });
      await loadProducts();
    } catch (err: any) {
      if (err?.status === 409 || err?.code === 'CONFLICT') {
        setErrorBanner(
          `Conflit d'intégrité (409 Conflict) : "${product.name}" figure déjà dans des commandes. Utilisez le bouton Archiver (status = inactive).`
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

  const displayed = products.filter(
    (p) => !onlyB2b || Boolean(p.terroirB2b?.isB2bLocal)
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-[#1A1D23]">
            Catalogue produits alimentaires
          </h1>
          <p className="text-sm text-[#6B7280]">
            Store documentaire MongoDB · API GraphQL Strawberry (/v1/graphql)
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
          >
            + Nouveau produit
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#E2E4E9] bg-white p-4">
        <input
          type="search"
          placeholder="Rechercher par nom ou code-barres EAN..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-w-[230px] flex-1 rounded-lg border border-[#E2E4E9] px-3 py-2 text-sm"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-lg border border-[#E2E4E9] bg-white px-3 py-2 text-sm"
        >
          <option value="">Toutes catégories</option>
          <option value="Fromagerie & Crémerie">Fromagerie &amp; Crémerie</option>
          <option value="Fruits & Maraîchage">Fruits &amp; Maraîchage</option>
          <option value="Épicerie Salée">Épicerie Salée</option>
          <option value="Boissons & Caves">Boissons &amp; Caves</option>
        </select>
        <label className="flex items-center gap-2 text-xs font-medium text-[#374151]">
          <input
            type="checkbox"
            checked={onlyB2b}
            onChange={(e) => setOnlyB2b(e.target.checked)}
          />
          TerroirDirect B2B
        </label>
        <label className="flex items-center gap-2 text-xs font-medium text-[#374151]">
          <input
            type="checkbox"
            checked={includeInactive}
            onChange={(e) => setIncludeInactive(e.target.checked)}
          />
          Voir les archivés
        </label>
      </div>

      <div className="rounded-lg border border-[#FED7AA] bg-[#FFF7ED] px-4 py-2.5 text-xs text-[#9A3412]">
        <strong>Règle d'intégrité :</strong> un produit déjà commandé ne peut
        pas être supprimé (erreur HTTP 409 Conflict), il doit être archivé (
        <code>status = inactive</code>).
      </div>

      {errorBanner && (
        <div className="flex items-center justify-between rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="font-semibold underline"
          >
            Fermer
          </button>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-48 animate-pulse rounded-xl border border-[#E2E4E9] bg-white p-4"
            />
          ))}
        </div>
      ) : displayed.length === 0 ? (
        <div className="rounded-xl border border-[#E2E4E9] bg-white p-8 text-center text-sm text-[#6B7280]">
          Aucun produit trouvé pour ces critères.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {displayed.map((p) => {
            const nutri = p.nutriscore ?? 'C';
            const isArchived = p.status === 'inactive';
            return (
              <article
                key={p.productId}
                className={`flex flex-col justify-between rounded-xl border border-[#E2E4E9] bg-white p-4 ${
                  isArchived ? 'opacity-60' : ''
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-xs font-bold ${
                        NUTRI_STYLES[nutri] ?? 'bg-[#E5E7EB]'
                      }`}
                    >
                      Nutri-Score {nutri}
                    </span>
                    {p.terroirB2b?.isB2bLocal ? (
                      <span className="rounded-full bg-[#DBEAFE] px-2.5 py-0.5 text-[11px] font-semibold text-[#1D4ED8]">
                        TerroirDirect B2B
                      </span>
                    ) : (
                      <span className="rounded-full bg-[#E5E7EB] px-2.5 py-0.5 text-[11px] font-semibold text-[#374151]">
                        Standard B2C
                      </span>
                    )}
                  </div>

                  <h2 className="mt-3 text-base font-semibold text-[#1A1D23]">
                    {p.name}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6B7280]">
                    {p.category} · EAN{' '}
                    <span className="font-mono">{p.barcode}</span>
                  </p>
                  {isArchived && (
                    <span className="mt-1 inline-block rounded-full bg-[#FEE2E2] px-2 py-0.5 text-[11px] font-semibold text-[#B91C1C]">
                      archivé (inactive)
                    </span>
                  )}
                </div>

                <div className="mt-4 border-t border-[#F1F2F4] pt-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-base font-semibold text-[#1A1D23]">
                      {formatEur(p.priceCents)}
                    </span>
                    <span className="font-mono text-xs text-[#6B7280]">
                      ID #{p.productId}
                    </span>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setQrProduct(p)}
                      className="rounded-md border border-[#E2E4E9] px-2.5 py-1 text-xs font-medium text-[#1A1D23] hover:bg-[#F9FAFB]"
                    >
                      QR Nutrition
                    </button>
                    {canWrite && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(p)}
                          className="rounded-md border border-[#E2E4E9] px-2.5 py-1 text-xs font-medium text-[#374151] hover:bg-[#F9FAFB]"
                        >
                          {isArchived ? 'Réactiver' : 'Archiver'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(p)}
                          className="rounded-md border border-[#FECACA] px-2.5 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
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
                <h3 className="text-lg font-semibold text-[#1A1D23]">
                  Fiche Nutritionnelle &amp; QR Code
                </h3>
                <p className="font-mono text-xs text-[#6B7280]">
                  {qrProduct.name} · EAN {qrProduct.barcode}
                </p>
              </div>
              <span
                className={`rounded px-2.5 py-1 font-mono text-xs font-bold ${
                  NUTRI_STYLES[qrProduct.nutriscore ?? 'C']
                }`}
              >
                Nutri-Score {qrProduct.nutriscore ?? 'C'}
              </span>
            </div>

            <div className="mt-4 rounded-lg border border-[#FED7AA] bg-[#FFF7ED] p-3 text-xs text-[#9A3412]">
              <strong>Allergènes déclarés :</strong>{' '}
              {qrProduct.allergens && qrProduct.allergens.length > 0
                ? qrProduct.allergens.join(', ')
                : 'Aucun allergène majeur déclaré'}
            </div>

            <table className="mt-4 w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E4E9] text-left text-[#6B7280]">
                  <th className="py-2">Nutriment (Open Food Facts)</th>
                  <th className="py-2 text-right">Pour 100 g</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F2F4]">
                <tr>
                  <td className="py-2">Énergie</td>
                  <td className="py-2 text-right font-mono">
                    {qrProduct.nutrition100g?.energyKcal ?? 0} kcal
                  </td>
                </tr>
                <tr>
                  <td className="py-2">Matières grasses (dont saturés)</td>
                  <td className="py-2 text-right font-mono">
                    {qrProduct.nutrition100g?.fatG ?? 0} g (
                    {qrProduct.nutrition100g?.saturatedFatG ?? 0} g)
                  </td>
                </tr>
                <tr>
                  <td className="py-2">Glucides (dont sucres)</td>
                  <td className="py-2 text-right font-mono">
                    {qrProduct.nutrition100g?.carbsG ?? 0} g (
                    {qrProduct.nutrition100g?.sugarsG ?? 0} g)
                  </td>
                </tr>
                <tr>
                  <td className="py-2">Protéines / Sel</td>
                  <td className="py-2 text-right font-mono">
                    {qrProduct.nutrition100g?.proteinsG ?? 0} g /{' '}
                    {qrProduct.nutrition100g?.saltG ?? 0} g
                  </td>
                </tr>
              </tbody>
            </table>

            {qrProduct.terroirB2b?.isB2bLocal && (
              <div className="mt-4 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3 text-xs text-[#1E40AF]">
                <div className="font-semibold">
                  TerroirDirect B2B ({qrProduct.terroirB2b.producerName})
                </div>
                <div className="mt-1 flex flex-wrap gap-3 font-mono">
                  {(qrProduct.terroirB2b.tiers ?? []).map((t) => (
                    <span key={t.minQty}>
                      {t.minQty}+ unités : {formatEur(t.unitPriceCents)}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setQrProduct(null)}
                className="rounded-lg bg-[#12151C] px-4 py-2 text-xs font-semibold text-white"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {createOpen && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreate}
            className="w-full max-w-md space-y-3 rounded-2xl bg-white p-6 shadow-xl"
          >
            <h3 className="text-lg font-semibold text-[#1A1D23]">
              Nouveau produit (GraphQL createProduct)
            </h3>
            <div>
              <label className="mb-1 block text-xs font-semibold">Nom *</label>
              <input
                required
                minLength={3}
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">
                Code-barres EAN *
              </label>
              <input
                required
                value={formBarcode}
                onChange={(e) => setFormBarcode(e.target.value)}
                className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 font-mono text-sm"
              />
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
                  className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  Nutri-Score
                </label>
                <select
                  value={formNutri}
                  onChange={(e) =>
                    setFormNutri(e.target.value as 'A' | 'B' | 'C' | 'D' | 'E')
                  }
                  className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm"
                >
                  {(['A', 'B', 'C', 'D', 'E'] as const).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">Rayon</label>
              <select
                value={formCategory}
                onChange={(e) => setFormCategory(e.target.value)}
                className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm"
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
                onClick={() => setCreateOpen(false)}
                className="rounded-lg border border-[#E2E4E9] px-4 py-2 text-xs font-medium"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white"
              >
                {submitting ? 'Enregistrement...' : 'Créer le produit'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};