import React, { useCallback, useEffect, useState } from 'react';
import { httpClient } from '../api/httpClient';
import { UserRole } from '../components/common/AppShell';

interface WarehouseRecord {
  id: number | string;
  name: string;
  used_units: number;
  capacity_units: number;
}

interface StockItemRecord {
  product_id: number;
  warehouse_name?: string;
  available_qty: number;
  reserved_qty: number;
}

export const LogisticsPage: React.FC<{ userRole?: UserRole | null }> = ({
  userRole = null,
}) => {
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [stocks, setStocks] = useState<StockItemRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canEditStock = userRole === 'admin' || userRole === 'logistics';

  const loadLogistics = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [whRes, stRes] = await Promise.all([
        httpClient.get<WarehouseRecord[]>('/warehouses'),
        httpClient.get<StockItemRecord[]>('/inventory/stock'),
      ]);
      setWarehouses(Array.isArray(whRes) ? whRes : []);
      setStocks(Array.isArray(stRes) ? stRes : []);
    } catch (err: any) {
      setErrorMsg(
        err?.status === 403
          ? 'Accès refusé (403) : rôle admin, analyst ou logistics requis.'
          : err?.message || 'Erreur lors du chargement des données logistiques.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLogistics();
  }, [loadLogistics]);

  const handleAdjustStock = async (item: StockItemRecord, delta: number) => {
    const nextQty = Math.max(0, item.available_qty + delta);
    setErrorMsg(null);
    try {
      await httpClient.put(`/inventory/${item.product_id}`, {
        available_qty: nextQty,
      });
      await loadLogistics();
    } catch (err: any) {
      setErrorMsg(
        err?.status === 403
          ? 'Modification refusée (403) : réservée aux rôles admin et logistics.'
          : err?.status === 409
          ? 'Conflit de réservation concurrente (409 Conflict).'
          : err?.message || 'Erreur lors de la mise à jour du stock.'
      );
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1.5 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#98A2B3]">
          <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
          Stocks &amp; entrepôts
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#172033]">
          Logistique &amp; Chambres froides
        </h1>
        <p className="mt-1 text-sm text-[#667085]">
          PostgreSQL (schéma inventory) · Réservations avec TTL 15 minutes
        </p>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
          {errorMsg}
        </div>
      )}

      <div className="rounded-2xl border border-[#E7EAF0] bg-white p-5 shadow-card md:p-6">
        <h2 className="mb-4 text-sm font-semibold text-[#172033]">
          Taux de remplissage des entrepôts frigorifiques
        </h2>

        {loading ? (
          <div className="py-6 text-sm text-[#6B7280]">
            Chargement des entrepôts...
          </div>
        ) : (
          <div className="space-y-4">
            {warehouses.map((w) => {
              const pct =
                w.capacity_units > 0
                  ? Math.round((w.used_units / w.capacity_units) * 100)
                  : 0;
              const isSaturated = pct > 90;
              return (
                <div key={w.id} className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-semibold text-[#1A1D23]">
                      {w.name}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-[#6B7280]">
                        {w.used_units} / {w.capacity_units} ({pct} %)
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          isSaturated
                            ? 'bg-[#FEF3C7] text-[#B45309]'
                            : 'bg-[#DCFCE7] text-[#15803D]'
                        }`}
                      >
                        {isSaturated ? 'Saturation proche (> 90 %)' : 'Nominal'}
                      </span>
                    </div>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EEF0F3]">
                    <div
                      className={`h-full rounded-full ${
                        isSaturated ? 'bg-[#D97706]' : 'bg-[#16A34A]'
                      }`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="table-wrap rounded-2xl border border-[#E7EAF0] bg-white shadow-card">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-[#E2E4E9] text-xs text-[#6B7280]">
              <th className="px-4 py-3">Produit ID</th>
              <th className="px-4 py-3">Entrepôt</th>
              <th className="px-4 py-3">Stock disponible</th>
              <th className="px-4 py-3">Réservé (Saga TTL)</th>
              <th className="px-4 py-3 text-right">Ajustement</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F2F4]">
            {stocks.map((s) => (
              <tr key={`${s.product_id}-${s.warehouse_name ?? 'default'}`}>
                <td className="px-4 py-3 font-mono font-semibold">
                  #{s.product_id}
                </td>
                <td className="px-4 py-3 text-xs text-[#6B7280]">
                  {s.warehouse_name ?? 'Entrepôt principal'}
                </td>
                <td className="px-4 py-3 font-mono font-semibold">
                  {s.available_qty}
                </td>
                <td className="px-4 py-3 font-mono text-xs text-[#B45309]">
                  {s.reserved_qty}
                </td>
                <td className="px-4 py-3 text-right">
                  {canEditStock ? (
                    <div className="inline-flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAdjustStock(s, -10)}
                        className="rounded border border-[#E2E4E9] px-2.5 py-1 font-mono text-xs hover:bg-[#F3F4F6]"
                      >
                        -10
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdjustStock(s, 10)}
                        className="rounded border border-[#E2E4E9] px-2.5 py-1 font-mono text-xs hover:bg-[#F3F4F6]"
                      >
                        +10
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs text-[#6B7280]">
                      Lecture seule (403)
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};