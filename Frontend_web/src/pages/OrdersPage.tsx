import React, { useCallback, useEffect, useState } from 'react';
import { httpClient } from '../api/httpClient';
import { UserRole } from '../components/common/AppShell';

interface OrderItemSummary {
  product_id: number;
  product_name: string;
  quantity: number;
  unit_price_cents: number;
}

interface OrderRecord {
  id: string;
  channel?: 'B2C' | 'B2B_TERROIR';
  total_cents: number;
  status:
    | 'created'
    | 'stock_reserved'
    | 'paid'
    | 'preparing'
    | 'delivered'
    | 'payment_failed'
    | 'cancelled';
  idempotency_key: string;
  created_at: string;
  items?: OrderItemSummary[];
}

const STATUS_META: Record<
  OrderRecord['status'],
  { label: string; badgeClass: string }
> = {
  created: { label: 'Créée', badgeClass: 'bg-[#E5E7EB] text-[#374151]' },
  stock_reserved: {
    label: 'Stock réservé',
    badgeClass: 'bg-[#DBEAFE] text-[#1D4ED8]',
  },
  paid: { label: 'Payée', badgeClass: 'bg-[#DCFCE7] text-[#15803D]' },
  preparing: {
    label: 'En préparation',
    badgeClass: 'bg-[#DBEAFE] text-[#1D4ED8]',
  },
  delivered: { label: 'Livrée', badgeClass: 'bg-[#E5E7EB] text-[#374151]' },
  payment_failed: {
    label: 'Paiement refusé (Stock rendu)',
    badgeClass: 'bg-[#FEE2E2] text-[#B91C1C]',
  },
  cancelled: { label: 'Annulée', badgeClass: 'bg-[#FEE2E2] text-[#B91C1C]' },
};

const formatEur = (cents: number) =>
  (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

export const OrdersPage: React.FC<{ userRole?: UserRole | null }> = ({
  userRole = null,
}) => {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canAdvanceLogistics =
    userRole === 'admin' || userRole === 'logistics';

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const query =
        statusFilter !== 'all'
          ? `?status=${encodeURIComponent(statusFilter)}`
          : '';
      const data = await httpClient.get<
        OrderRecord[] | { items: OrderRecord[] }
      >(`/orders${query}`);
      setOrders(Array.isArray(data) ? data : data.items ?? []);
    } catch (err: any) {
      setErrorMsg(
        err?.status === 403
          ? 'Accès refusé (403) : rôle admin, analyst ou logistics requis.'
          : err?.status === 503
          ? 'Service Commandes temporairement indisponible (HTTP 503).'
          : err?.message || 'Erreur lors du chargement des commandes.'
      );
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  const handleInspectOrder = async (orderId: string) => {
    try {
      const detail = await httpClient.get<OrderRecord>(`/orders/${orderId}`);
      setSelectedOrder(detail);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Impossible de charger le détail.');
    }
  };

  const handleAdvanceStatus = async (
    orderId: string,
    nextStatus: 'preparing' | 'delivered'
  ) => {
    try {
      await httpClient.patch(`/orders/${orderId}/status`, {
        status: nextStatus,
      });
      await fetchOrders();
    } catch (err: any) {
      setErrorMsg(
        err?.status === 403
          ? 'Action refusée (403) : réservée aux rôles admin et logistics.'
          : err?.message || 'Échec de mise à jour du statut.'
      );
    }
  };

  const failedOrders = orders.filter((o) => o.status === 'payment_failed');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="mb-1.5 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#98A2B3]">
            <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
            Flux de commandes
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#172033]">
            Commandes &amp; Orchestration Saga
          </h1>
          <p className="mt-1 text-sm text-[#667085]">
            PostgreSQL (schéma orders) · API REST /v1/orders
          </p>
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="field"
        >
          <option value="all">Tous les statuts</option>
          <option value="paid">Payées (paid)</option>
          <option value="preparing">En préparation</option>
          <option value="delivered">Livrées</option>
          <option value="payment_failed">Paiement refusé (Saga)</option>
        </select>
      </div>

      {failedOrders.length > 0 && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
          <strong>Compensation Saga active :</strong> {failedOrders.length}{' '}
          commande(s) dépassant le plafond de 200,00 € ont été refusées par
          Paiement (HTTP 422). Le stock réservé a été automatiquement libéré via{' '}
          <code>POST /v1/inventory/release</code>.
        </div>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
          {errorMsg}
        </div>
      )}

      <div className="table-wrap rounded-2xl border border-[#E7EAF0] bg-white shadow-card">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-[#E2E4E9] text-xs text-[#6B7280]">
              <th className="px-4 py-3">Réf.</th>
              <th className="px-4 py-3">Canal</th>
              <th className="px-4 py-3">Montant</th>
              <th className="px-4 py-3">Statut Saga</th>
              <th className="px-4 py-3">Idempotency-Key</th>
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F2F4]">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[#6B7280]">
                  Chargement des commandes depuis /v1/orders...
                </td>
              </tr>
            ) : orders.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[#6B7280]">
                  Aucune commande enregistrée pour ce filtre.
                </td>
              </tr>
            ) : (
              orders.map((ord) => {
                const meta = STATUS_META[ord.status] ?? {
                  label: ord.status,
                  badgeClass: 'bg-[#E5E7EB]',
                };
                return (
                  <tr key={ord.id} className="data-row">
                    <td className="px-4 py-3 font-mono font-semibold">
                      #{ord.id.slice(0, 8)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          ord.channel === 'B2B_TERROIR'
                            ? 'bg-[#DBEAFE] text-[#1D4ED8]'
                            : 'bg-[#E5E7EB] text-[#374151]'
                        }`}
                      >
                        {ord.channel ?? 'B2C'}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold">
                      {formatEur(ord.total_cents)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#6B7280]">
                      {ord.idempotency_key}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#6B7280]">
                      {new Date(ord.created_at).toLocaleString('fr-FR')}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleInspectOrder(ord.id)}
                          className="rounded-md border border-[#E2E4E9] px-2.5 py-1 text-xs font-medium hover:bg-[#F3F4F6]"
                        >
                          Détail
                        </button>
                        {canAdvanceLogistics && ord.status === 'paid' && (
                          <button
                            type="button"
                            onClick={() =>
                              handleAdvanceStatus(ord.id, 'preparing')
                            }
                            className="rounded-md bg-[#2563EB] px-2.5 py-1 text-xs font-semibold text-white"
                          >
                            Préparer
                          </button>
                        )}
                        {canAdvanceLogistics && ord.status === 'preparing' && (
                          <button
                            type="button"
                            onClick={() =>
                              handleAdvanceStatus(ord.id, 'delivered')
                            }
                            className="rounded-md bg-[#16A34A] px-2.5 py-1 text-xs font-semibold text-white"
                          >
                            Livrer
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {selectedOrder && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="font-mono text-lg font-semibold">
              Commande #{selectedOrder.id}
            </h3>
            <p className="mt-1 text-xs text-[#6B7280]">
              Lignes immuables figées au moment de la commande (order_items)
            </p>
            <table className="mt-4 w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E4E9] text-left text-[#6B7280]">
                  <th className="py-2">Produit</th>
                  <th className="py-2 text-right">Qté</th>
                  <th className="py-2 text-right">Prix unitaire figé</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F2F4]">
                {(selectedOrder.items ?? []).map((it, idx) => (
                  <tr key={idx}>
                    <td className="py-2 font-medium">{it.product_name}</td>
                    <td className="py-2 text-right font-mono">{it.quantity}</td>
                    <td className="py-2 text-right font-mono">
                      {formatEur(it.unit_price_cents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="rounded-lg bg-[#12151C] px-4 py-2 text-xs font-semibold text-white"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};