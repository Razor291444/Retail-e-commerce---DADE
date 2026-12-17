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
  id: number;
  customer_id?: number;
  total_cents: number;
  status:
    | 'PENDING'
    | 'PAID'
    | 'PREPARING'
    | 'DELIVERED'
    | 'PAYMENT_FAILED'
    | 'CANCELLED';
  created_at: string;
  items?: OrderItemSummary[];
}

const STATUS_META: Record<
  OrderRecord['status'],
  { label: string; badgeClass: string }
> = {
  PENDING: { label: 'En cours', badgeClass: 'bg-[#E5E7EB] text-[#374151]' },
  PAID: { label: 'Payée', badgeClass: 'bg-[#DCFCE7] text-[#15803D]' },
  PREPARING: {
    label: 'En préparation',
    badgeClass: 'bg-[#DBEAFE] text-[#1D4ED8]',
  },
  DELIVERED: { label: 'Livrée', badgeClass: 'bg-[#E5E7EB] text-[#374151]' },
  PAYMENT_FAILED: {
    label: 'Paiement refusé (Stock rendu)',
    badgeClass: 'bg-[#FEE2E2] text-[#B91C1C]',
  },
  CANCELLED: { label: 'Annulée', badgeClass: 'bg-[#FEE2E2] text-[#B91C1C]' },
};

const formatEur = (cents: number) =>
  (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

function getOrderErrorMessage(error: unknown, fallback: string): string {
  const status =
    typeof error === 'object' && error !== null && 'status' in error &&
    typeof error.status === 'number' ? error.status : undefined;
  if (status === 401) return 'Votre session a expiré. Reconnectez-vous.';
  if (status === 403) return 'Votre compte ne permet pas de consulter ou modifier ces commandes.';
  if (status === 404) return 'Cette commande est introuvable.';
  if (status === 409) return 'Cette transition n’est pas autorisée pour le statut actuel.';
  if (status === 422) return 'Les informations envoyées ne sont pas valides.';
  if (status === 429) return 'Trop de requêtes. Patientez avant de réessayer.';
  if (status && status >= 500) return 'Le service Commandes est temporairement indisponible.';
  return fallback;
}

export const OrdersPage: React.FC<{ userRole?: UserRole | null }> = ({
  userRole = null,
}) => {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [pageSize, setPageSize] = useState(20);
  const [offset, setOffset] = useState(0);
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canAdvanceLogistics =
    userRole === 'admin' || userRole === 'logistics';

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams({
        limit: String(pageSize),
        offset: String(offset),
      });
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const data = await httpClient.get<OrderRecord[]>(`/api/orders?${params.toString()}`);
      setOrders(data);
    } catch (err: any) {
      setOrders([]);
      setErrorMsg(getOrderErrorMessage(err, 'Impossible de charger les commandes.'));
    } finally {
      setLoading(false);
    }
  }, [offset, pageSize, search, statusFilter]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  const handleInspectOrder = async (orderId: number) => {
    try {
      const detail = await httpClient.get<OrderRecord>(`/api/orders/${orderId}`);
      setSelectedOrder(detail);
    } catch (err: any) {
      setErrorMsg(getOrderErrorMessage(err, 'Impossible de charger le détail.'));
    }
  };

  const handleAdvanceStatus = async (
    orderId: number,
    nextStatus: 'PREPARING' | 'DELIVERED'
  ) => {
    try {
      await httpClient.patch(`/api/orders/${orderId}/status`, {
        status: nextStatus,
      });
      await fetchOrders();
    } catch (err: any) {
      setErrorMsg(getOrderErrorMessage(err, 'Échec de mise à jour du statut.'));
    }
  };

  const displayedOrders =
    statusFilter === 'all'
      ? orders
      : orders.filter((order) => order.status === statusFilter);
  const failedOrders = orders.filter((o) => o.status === 'PAYMENT_FAILED');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="mb-1.5 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#98A2B3]">
            <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
            Flux de commandes
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#172033]">
            Commandes
          </h1>
          <p className="mt-1 text-sm text-[#667085]">
            Suivi et traitement des commandes
          </p>
        </div>

        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setOffset(0);
          }}
          className="field"
        >
          <option value="all">Tous les statuts</option>
          <option value="PAID">Payées</option>
          <option value="PREPARING">En préparation</option>
          <option value="DELIVERED">Livrées</option>
          <option value="PAYMENT_FAILED">Paiement refusé</option>
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setOffset(0);
          }}
          placeholder="Rechercher par numéro ou statut"
          aria-label="Rechercher dans les commandes"
          className="field min-w-64"
        />
        <button
          type="button"
          onClick={() => {
            setPageSize((current) => current === 20 ? 50 : current === 50 ? 100 : 20);
            setOffset(0);
          }}
          className="rounded-lg border border-[#E7EAF0] bg-white px-3 py-2 text-xs font-semibold text-[#344054]"
        >
          {pageSize} par page
        </button>
      </div>

      {failedOrders.length > 0 && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
          <strong>Commandes refusées sur cette page :</strong> {failedOrders.length}{' '}
          paiement(s) refusé(s); le stock a été rendu.
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]" role="alert">
          {errorMsg}
          <button
            type="button"
            onClick={() => void fetchOrders()}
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
              <th className="px-4 py-3">Réf.</th>
              <th className="px-4 py-3">Montant</th>
              <th className="px-4 py-3">Statut</th>
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F2F4]">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-[#6B7280]">
                  Chargement des commandes…
                </td>
              </tr>
            ) : errorMsg ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-[#991B1B]">
                  Données des commandes indisponibles.
                </td>
              </tr>
            ) : displayedOrders.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-[#6B7280]">
                  Aucune commande ne correspond à ce filtre.
                </td>
              </tr>
            ) : (
              displayedOrders.map((ord) => {
                const meta = STATUS_META[ord.status] ?? {
                  label: ord.status,
                  badgeClass: 'bg-[#E5E7EB]',
                };
                return (
                  <tr key={ord.id} className="data-row">
                    <td className="px-4 py-3 font-mono font-semibold">
                      #{ord.id}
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
                        {canAdvanceLogistics && ord.status === 'PAID' && (
                          <button
                            type="button"
                            onClick={() => handleAdvanceStatus(ord.id, 'PREPARING')}
                            className="rounded-md bg-[#2563EB] px-2.5 py-1 text-xs font-semibold text-white"
                          >
                            Préparer
                          </button>
                        )}
                        {canAdvanceLogistics && ord.status === 'PREPARING' && (
                          <button
                            type="button"
                            onClick={() => handleAdvanceStatus(ord.id, 'DELIVERED')}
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

      <div className="flex items-center justify-between text-xs text-[#667085]">
        <button
          type="button"
          onClick={() => setOffset((current) => Math.max(0, current - pageSize))}
          disabled={loading || offset === 0}
          className="rounded-lg border border-[#E7EAF0] bg-white px-3 py-2 font-semibold disabled:opacity-50"
        >
          Précédent
        </button>
        <span>Page {Math.floor(offset / pageSize) + 1}</span>
        <button
          type="button"
          onClick={() => setOffset((current) => current + pageSize)}
          disabled={loading || orders.length < pageSize}
          className="rounded-lg border border-[#E7EAF0] bg-white px-3 py-2 font-semibold disabled:opacity-50"
        >
          Suivant
        </button>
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
              Articles et prix unitaires enregistrés lors de la commande.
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