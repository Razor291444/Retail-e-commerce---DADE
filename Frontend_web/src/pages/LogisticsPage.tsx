import React, { useCallback, useEffect, useState } from 'react';
import { ApiError, httpClient } from '../api/httpClient';
import { UserRole } from '../components/common/AppShell';

interface StockItem {
  product_id: number;
  warehouse_id: number;
  quantity: number;
  reserved_quantity: number;
  available_quantity: number;
  reorder_threshold: number;
  updated_at: string;
}

interface StockPage {
  items: StockItem[];
  total: number;
}

function getInventoryErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Votre session a expiré. Reconnectez-vous.';
    if (error.status === 403) return 'Votre compte ne permet pas cette action.';
    if (error.status === 404) return 'La ressource de stock est introuvable. Actualisez puis réessayez.';
    if (error.status === 409) return 'La quantité ne peut pas être inférieure au stock réservé.';
    if (error.status === 422) return 'La quantité ou le seuil saisi n’est pas valide.';
    if (error.status === 429) return 'Trop de requêtes. Patientez avant de réessayer.';
    if (error.status >= 500) return 'Le service Inventaire est momentanément indisponible. Réessayez dans quelques instants.';
  }
  return fallback;
}

export const LogisticsPage: React.FC<{ userRole?: UserRole | null }> = ({
  userRole = null,
}) => {
  const [stocks, setStocks] = useState<StockItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);

  const canEditStock = userRole === 'admin' || userRole === 'logistics';

  const loadInventory = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const page = await httpClient.get<StockPage>(
        '/api/inventory?limit=200&offset=0',
      );
      const allStocks = [...page.items];
      for (let offset = allStocks.length; offset < page.total; offset += 200) {
        const nextPage = await httpClient.get<StockPage>(
          `/api/inventory?limit=200&offset=${offset}`,
        );
        allStocks.push(...nextPage.items);
      }
      setStocks(allStocks);
    } catch (err: any) {
      setStocks([]);
      setErrorMsg(getInventoryErrorMessage(err, 'Impossible de charger les stocks.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInventory();
  }, [loadInventory]);

  const adjustStock = async (item: StockItem, delta: number) => {
    const quantity = Math.max(item.reserved_quantity, item.quantity + delta);
    const key = `${item.product_id}-${item.warehouse_id}`;
    setUpdating(key);
    setErrorMsg(null);
    try {
      await httpClient.patch(
        `/api/inventory/${item.product_id}/warehouses/${item.warehouse_id}`,
        { quantity },
      );
      await loadInventory();
    } catch (err: any) {
      setErrorMsg(getInventoryErrorMessage(err, 'Impossible de modifier ce stock.'));
    } finally {
      setUpdating(null);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1.5 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#98A2B3]">
          <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
          Stocks
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#172033]">
          Inventaire &amp; logistique
        </h1>
        <p className="mt-1 text-sm text-[#667085]">
          Quantités et seuils de réapprovisionnement par emplacement.
        </p>
      </div>

      {errorMsg && (
        <div
          className="flex items-center justify-between gap-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
          role="alert"
        >
          {errorMsg}
          <button
            type="button"
            onClick={() => void loadInventory()}
            disabled={loading}
            className="font-semibold underline disabled:opacity-50"
          >
            Réessayer
          </button>
        </div>
      )}

      <div className="table-wrap rounded-2xl border border-[#E7EAF0] bg-white shadow-card">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-[#E2E4E9] text-xs text-[#6B7280]">
              <th className="px-4 py-3">Produit</th>
              <th className="px-4 py-3">Emplacement</th>
              <th className="px-4 py-3">Quantité</th>
              <th className="px-4 py-3">Disponible</th>
              <th className="px-4 py-3">Réservé</th>
              <th className="px-4 py-3">Seuil</th>
              <th className="px-4 py-3 text-right">Ajustement</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F2F4]">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[#6B7280]">
                  Chargement des stocks…
                </td>
              </tr>
            ) : errorMsg ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[#991B1B]">
                  Données d’inventaire indisponibles.
                </td>
              </tr>
            ) : stocks.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[#6B7280]">
                  Aucun stock disponible.
                </td>
              </tr>
            ) : (
              stocks.map((stock) => {
                const key = `${stock.product_id}-${stock.warehouse_id}`;
                const belowThreshold =
                  stock.available_quantity <= stock.reorder_threshold;
                return (
                  <tr key={key} className="data-row">
                    <td className="px-4 py-3 font-semibold">
                      #{stock.product_id}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#6B7280]">
                      #{stock.warehouse_id}
                    </td>
                    <td className="px-4 py-3 font-mono">{stock.quantity}</td>
                    <td
                      className={`px-4 py-3 font-mono font-semibold ${
                        belowThreshold ? 'text-[#B42318]' : 'text-[#172033]'
                      }`}
                    >
                      {stock.available_quantity}
                    </td>
                    <td className="px-4 py-3 font-mono">
                      {stock.reserved_quantity}
                    </td>
                    <td className="px-4 py-3 font-mono">
                      {stock.reorder_threshold}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canEditStock ? (
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => void adjustStock(stock, -10)}
                            disabled={
                              updating === key ||
                              stock.quantity - 10 < stock.reserved_quantity
                            }
                            className="rounded border border-[#E2E4E9] px-2.5 py-1 font-mono text-xs hover:bg-[#F3F4F6] disabled:opacity-40"
                          >
                            -10
                          </button>
                          <button
                            type="button"
                            onClick={() => void adjustStock(stock, 10)}
                            disabled={updating === key}
                            className="rounded border border-[#E2E4E9] px-2.5 py-1 font-mono text-xs hover:bg-[#F3F4F6] disabled:opacity-40"
                          >
                            +10
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-[#6B7280]">Lecture seule</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
