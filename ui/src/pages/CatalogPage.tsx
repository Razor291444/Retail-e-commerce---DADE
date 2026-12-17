import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api/httpClient';
import { graphqlClient } from '../api/graphqlClient';
import { UserRole } from '../components/common/AppShell';

type ProductStatus = 'ACTIVE' | 'INACTIVE';

interface CatalogProduct {
  productId: number;
  barcode: string;
  name: string;
  brand?: string | null;
  category: string;
  imageUrl?: string | null;
  priceCents: number;
  status: ProductStatus;
}

interface ProductPage {
  items: CatalogProduct[];
  totalCount: number;
}

const PAGE_SIZE = 100;

const formatEur = (cents: number) =>
  (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

const LIST_PRODUCTS_QUERY = `
  query GetCatalogProducts($filter: ProductFilter, $limit: Int!, $offset: Int!) {
    products(filter: $filter, limit: $limit, offset: $offset) {
      items {
        productId
        barcode
        name
        brand
        category
        imageUrl
        priceCents
        status
      }
      totalCount
    }
  }
`;

const CREATE_PRODUCT_MUTATION = `
  mutation CreateProduct($input: CreateProductInput!) {
    createProduct(input: $input) {
      productId
      barcode
      name
      brand
      category
      imageUrl
      priceCents
      status
    }
  }
`;

const UPDATE_PRODUCT_MUTATION = `
  mutation UpdateProduct($productId: Int!, $input: UpdateProductInput!) {
    updateProduct(productId: $productId, input: $input) {
      productId
    }
  }
`;

const ARCHIVE_PRODUCT_MUTATION = `
  mutation ArchiveProduct($productId: Int!) {
    archiveProduct(productId: $productId) {
      status
    }
  }
`;

const DELETE_PRODUCT_MUTATION = `
  mutation DeleteProduct($productId: Int!) {
    deleteProduct(productId: $productId)
  }
`;

function getErrorMessage(error: unknown, fallback: string): string {
  const status = error instanceof ApiError ? error.status : undefined;
  if (status === 401) return 'Votre session a expiré. Reconnectez-vous.';
  if (status === 403) return 'Votre compte ne permet pas cette action.';
  if (status === 404) return 'Ce produit n’existe plus dans le catalogue.';
  if (status === 400) return 'Vérifiez les informations du produit puis réessayez.';
  if (status === 409) return 'Ce code-barres est déjà utilisé par un autre produit.';
  if (status === 422) return 'Les informations saisies ne sont pas valides.';
  if (status === 429) return 'Trop de requêtes. Patientez avant de réessayer.';
  if (status && status >= 500) return 'Le catalogue est temporairement indisponible.';
  return error instanceof Error ? error.message : fallback;
}

export const CatalogPage: React.FC<{ userRole?: UserRole | null }> = ({
  userRole = null,
}) => {
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [conflictProduct, setConflictProduct] = useState<CatalogProduct | null>(
    null,
  );
  const [formModal, setFormModal] = useState<'create' | CatalogProduct | null>(
    null,
  );
  const [formName, setFormName] = useState('');
  const [formBarcode, setFormBarcode] = useState('');
  const [formBrand, setFormBrand] = useState('');
  const [formCategory, setFormCategory] = useState('');
  const [formPriceEur, setFormPriceEur] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const canWrite = userRole === 'admin' || userRole === 'catalog_manager';
  const canDelete = userRole === 'admin';

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const statuses: ProductStatus[] = includeInactive
        ? ['ACTIVE', 'INACTIVE']
        : ['ACTIVE'];
      const pages = await Promise.all(
        statuses.map((status) =>
          graphqlClient.request<{ products: ProductPage }>(
            LIST_PRODUCTS_QUERY,
            {
              filter: {
                search: search.trim() || null,
                category: category || null,
                status,
              },
              limit: PAGE_SIZE,
              offset,
            },
          ),
        ),
      );
      setProducts(pages.flatMap((page) => page.products.items));
      setTotalCount(
        pages.reduce((total, page) => total + page.products.totalCount, 0),
      );
    } catch (error) {
      setErrorBanner(getErrorMessage(error, 'Impossible de charger le catalogue.'));
      setProducts([]);
      setTotalCount(0);
    } finally {
      setLoading(false);
    }
  }, [category, includeInactive, offset, search]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  const categories = useMemo(
    () =>
      Array.from(new Set(products.map((product) => product.category.trim())))
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, 'fr')),
    [products],
  );

  const openCreateModal = () => {
    setErrorBanner(null);
    setSuccessBanner(null);
    setFormName('');
    setFormBarcode('');
    setFormBrand('');
    setFormCategory('');
    setFormPriceEur('');
    setFormModal('create');
  };

  const openEditModal = (product: CatalogProduct) => {
    setErrorBanner(null);
    setSuccessBanner(null);
    setFormName(product.name);
    setFormBarcode(product.barcode);
    setFormBrand(product.brand ?? '');
    setFormCategory(product.category);
    setFormPriceEur((product.priceCents / 100).toFixed(2));
    setFormModal(product);
  };

  const handleSubmitProduct = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = formName.trim();
    const barcode = formBarcode.trim();
    const categoryValue = formCategory.trim();
    const priceCents = Math.round(
      Number.parseFloat(formPriceEur.replace(',', '.')) * 100,
    );
    if (!name || !categoryValue) {
      setErrorBanner('Le nom et la catégorie sont obligatoires.');
      return;
    }
    if (!/^[0-9]{8,14}$/.test(barcode)) {
      setErrorBanner('Le code-barres doit contenir 8 à 14 chiffres.');
      return;
    }
    if (!Number.isFinite(priceCents) || priceCents < 0) {
      setErrorBanner('Saisissez un prix valide.');
      return;
    }
    setSubmitting(true);
    setErrorBanner(null);
    setSuccessBanner(null);
    try {
      const input = {
        name,
        barcode,
        brand: formBrand.trim() || null,
        category: categoryValue,
        priceCents,
      };
      if (formModal === 'create') {
        const result = await graphqlClient.request<{
          createProduct: CatalogProduct;
        }>(CREATE_PRODUCT_MUTATION, { input });
        setProducts([result.createProduct]);
        setTotalCount(1);
        setFormModal(null);
        setSearch(result.createProduct.name);
        setCategory('');
        setIncludeInactive(false);
        setOffset(0);
        setSuccessBanner('Produit ajouté au catalogue.');
        if (
          search === result.createProduct.name &&
          !category &&
          !includeInactive &&
          offset === 0
        ) {
          await loadProducts();
        }
        return;
      } else if (formModal) {
        await graphqlClient.request(UPDATE_PRODUCT_MUTATION, {
          productId: formModal.productId,
          input: {
            name: input.name,
            brand: input.brand,
            category: input.category,
            priceCents: input.priceCents,
          },
        });
      }
      setFormModal(null);
      await loadProducts();
      setSuccessBanner('Modifications enregistrées.');
    } catch (error) {
      setErrorBanner(getErrorMessage(error, 'Impossible d’enregistrer le produit.'));
    } finally {
      setSubmitting(false);
    }
  };

  const archiveProduct = async (product: CatalogProduct) => {
    setErrorBanner(null);
    setConflictProduct(null);
    try {
      await graphqlClient.request(ARCHIVE_PRODUCT_MUTATION, {
        productId: product.productId,
      });
      await loadProducts();
    } catch (error) {
      setErrorBanner(getErrorMessage(error, 'Impossible d’archiver le produit.'));
    }
  };

  const deleteProduct = async (product: CatalogProduct) => {
    setErrorBanner(null);
    setConflictProduct(null);
    try {
      await graphqlClient.request(DELETE_PRODUCT_MUTATION, {
        productId: product.productId,
      });
      await loadProducts();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setConflictProduct(product);
        setErrorBanner(
          `La suppression de « ${product.name} » est refusée. Vous pouvez archiver le produit.`,
        );
      } else {
        setErrorBanner(getErrorMessage(error, 'Impossible de supprimer le produit.'));
      }
    }
  };

  const handleExportCsv = () => {
    const header = 'barcode,name,brand,category,price_eur,status\n';
    const rows = products
      .map(
        (product) =>
          `"${product.barcode}","${product.name.replace(/"/g, '""')}","${
            product.brand?.replace(/"/g, '""') ?? ''
          }","${product.category.replace(/"/g, '""')}",${(
            product.priceCents / 100
          ).toFixed(2)},${product.status}`,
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
            Catalogue produits
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#172033]">
            Produits alimentaires
          </h1>
          <p className="mt-1 text-sm text-[#667085]">
            Informations produit et prix issus du catalogue.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="rounded-xl border border-[#E7EAF0] bg-white px-3.5 py-2 text-right shadow-card">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#98A2B3]">
              Références correspondantes
            </div>
            <div className="font-mono text-lg font-bold text-[#172033]">
              {totalCount}
            </div>
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={products.length === 0 || loading}
            className="rounded-xl border border-[#E7EAF0] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#344054] shadow-card transition hover:bg-[#F8FAFC] disabled:opacity-50"
          >
            Export CSV
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={openCreateModal}
              className="rounded-xl bg-[#2563EB] px-4 py-2.5 text-xs font-semibold text-white shadow-sm shadow-blue-200 transition hover:bg-[#1749B2]"
            >
              + Nouveau produit
            </button>
          )}
          {successBanner ? (
            <div
              className="rounded-xl border border-[#ABEFC6] bg-[#ECFDF3] px-4 py-3 text-xs text-[#027A48]"
              role="status"
            >
              {successBanner}
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#E7EAF0] bg-white p-4 shadow-card">
        <input
          type="search"
          placeholder="Rechercher un produit ou une marque…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setOffset(0);
          }}
          className="field min-w-[230px] flex-1"
        />
        <select
          value={category}
          onChange={(event) => {
            setCategory(event.target.value);
            setOffset(0);
          }}
          className="field"
        >
          <option value="">Toutes catégories</option>
          {categories.map((value) => (
            <option key={value} value={value}>{value}</option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-xs font-medium text-[#374151]">
          <input
            type="checkbox"
            checked={includeInactive}
            onChange={(event) => {
              setIncludeInactive(event.target.checked);
              setOffset(0);
            }}
          />
          Inclure les produits archivés
        </label>
      </div>

      {errorBanner && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
          role="alert"
        >
          <span>{errorBanner}</span>
          <div className="flex items-center gap-2">
            {conflictProduct && (
              <button
                type="button"
                onClick={() => void archiveProduct(conflictProduct)}
                className="rounded-lg bg-[#B42318] px-3 py-1 font-semibold text-white"
              >
                Archiver le produit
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
          {[1, 2, 3].map((item) => (
            <div
              key={item}
              className="h-64 animate-pulse rounded-2xl border border-[#E7EAF0] bg-white p-4 shadow-card"
            />
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="rounded-2xl border border-[#E7EAF0] bg-white p-10 text-center text-sm text-[#667085] shadow-card">
          Aucun produit trouvé pour ces critères.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {products.map((product) => {
            const archived = product.status === 'INACTIVE';
            return (
              <article
                key={product.productId}
                className={`product-card flex flex-col justify-between rounded-2xl border border-[#E7EAF0] bg-white p-4 shadow-card ${
                  archived ? 'opacity-65' : ''
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-[#EEF4FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#2459C4]">
                      {product.category}
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      archived
                        ? 'bg-[#FEE2E2] text-[#B91C1C]'
                        : 'bg-[#ECFDF3] text-[#027A48]'
                    }`}>
                      {archived ? 'Archivé' : 'Actif'}
                    </span>
                  </div>
                  {product.imageUrl ? (
                    <img
                      src={product.imageUrl}
                      alt={product.name}
                      className="mt-3 h-32 w-full rounded-xl bg-[#F4F6FA] object-cover"
                    />
                  ) : (
                    <div className="mt-3 flex h-32 w-full items-center justify-center rounded-xl bg-[#F4F6FA] text-xs font-medium text-[#98A2B3]">
                      Image non disponible
                    </div>
                  )}
                  <h2 className="mt-3 line-clamp-2 text-base font-semibold text-[#172033]">
                    {product.name}
                  </h2>
                  <p className="mt-1 text-xs text-[#667085]">
                    EAN <span className="font-mono">{product.barcode}</span>
                    {product.brand ? ` · ${product.brand}` : ''}
                  </p>
                </div>
                <div className="mt-4 border-t border-[#F1F2F4] pt-3">
                  <div className="text-[10px] font-semibold uppercase text-[#98A2B3]">
                    Prix unitaire
                  </div>
                  <span className="font-mono text-lg font-bold text-[#172033]">
                    {formatEur(product.priceCents)}
                  </span>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {canWrite && !archived && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(product)}
                          className="rounded-lg border border-[#E2E4E9] px-2.5 py-1.5 text-xs font-medium text-[#344054] hover:bg-[#F9FAFB]"
                        >
                          Modifier
                        </button>
                        <button
                          type="button"
                          onClick={() => void archiveProduct(product)}
                          className="rounded-lg border border-[#E2E4E9] px-2.5 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#F9FAFB]"
                        >
                          Archiver
                        </button>
                      </>
                    )}
                    {canDelete && archived && (
                      <button
                        type="button"
                        onClick={() => void deleteProduct(product)}
                        className="rounded-lg border border-[#FECACA] px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        Supprimer
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
          disabled={loading || offset === 0}
          className="rounded-lg border border-[#E2E4E9] px-3 py-2 text-xs disabled:opacity-50"
        >
          Précédent
        </button>
        <span className="text-xs text-[#667085]">
          {totalCount === 0 ? 0 : offset + 1}–{Math.min(offset + PAGE_SIZE, totalCount)} sur {totalCount}
        </span>
        <button
          type="button"
          onClick={() => setOffset(offset + PAGE_SIZE)}
          disabled={loading || offset + PAGE_SIZE >= totalCount}
          className="rounded-lg border border-[#E2E4E9] px-3 py-2 text-xs disabled:opacity-50"
        >
          Suivant
        </button>
      </div>

      {formModal && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/45 p-4">
          <form
            onSubmit={handleSubmitProduct}
            className="w-full max-w-md space-y-3.5 rounded-2xl bg-white p-6 shadow-xl"
          >
            <h3 className="text-lg font-semibold text-[#172033]">
              {formModal === 'create' ? 'Nouveau produit' : 'Modifier le produit'}
            </h3>
            <label className="block text-xs font-semibold">
              Nom
              <input required value={formName} onChange={(event) => setFormName(event.target.value)} className="field mt-1 w-full" />
            </label>
            <label className="block text-xs font-semibold">
              Code-barres
              <input required inputMode="numeric" maxLength={14} value={formBarcode} onChange={(event) => setFormBarcode(event.target.value)} className="field mt-1 w-full font-mono" />
            </label>
            <label className="block text-xs font-semibold">
              Marque
              <input value={formBrand} onChange={(event) => setFormBrand(event.target.value)} className="field mt-1 w-full" />
            </label>
            <label className="block text-xs font-semibold">
              Catégorie
              <input required value={formCategory} onChange={(event) => setFormCategory(event.target.value)} className="field mt-1 w-full" />
            </label>
            <label className="block text-xs font-semibold">
              Prix (€)
              <input required type="number" min="0" step="0.01" value={formPriceEur} onChange={(event) => setFormPriceEur(event.target.value)} className="field mt-1 w-full" />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setFormModal(null)} className="rounded-lg border border-[#E2E4E9] px-3 py-2 text-xs">
                Annuler
              </button>
              <button type="submit" disabled={submitting} className="rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
                {submitting ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
