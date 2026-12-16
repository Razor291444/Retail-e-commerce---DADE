import React, { useCallback, useEffect, useState } from 'react';
import { ApiError, httpClient } from '../api/httpClient';

interface OrderRecord {
  id: number;
  status: string;
  total_cents: number;
  created_at: string;
}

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

interface AlertItem {
  id: string;
  severity: string;
  title: string;
  message: string;
  occurred_at: string;
}

interface DashboardData {
  orders: { value: OrderRecord[] | null; error: string | null };
  stocks: { value: StockItem[] | null; error: string | null };
  alerts: { value: AlertItem[] | null; error: string | null };
}

function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Votre session a expiré. Reconnectez-vous.';
    if (error.status === 403) return 'Votre compte ne permet pas de consulter ces données.';
    if (error.status === 404) return 'Une source de données n’est pas disponible.';
    if (error.status === 409) return 'Les données ont changé. Actualisez le tableau de bord.';
    if (error.status === 422) return 'La demande de données n’a pas été acceptée.';
    if (error.status === 429) return 'Trop de requêtes. Patientez avant d’actualiser.';
    if (error.status >= 500) return 'Un service requis est momentanément indisponible.';
    return 'Impossible de charger les données du tableau de bord.';
  }
  return error instanceof Error
    ? error.message
    : 'Impossible de charger les données du tableau de bord.';
}

const formatEur = (cents: number) =>
  (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

const formatTime = (value: string) =>
  new Date(value).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    const [ordersResult, stocksResult, alertsResult] = await Promise.allSettled([
      httpClient.get<OrderRecord[]>('/api/orders?limit=200'),
      (async () => {
        const firstStockPage = await httpClient.get<StockPage>(
          '/api/inventory?limit=200&offset=0',
        );
        const stocks = [...firstStockPage.items];
        for (let offset = stocks.length; offset < firstStockPage.total; offset += 200) {
          const page = await httpClient.get<StockPage>(
            `/api/inventory?limit=200&offset=${offset}`,
          );
          stocks.push(...page.items);
        }
        return stocks;
      })(),
      httpClient.get<{ items: AlertItem[] }>(
        '/api/alerts?active_only=true&limit=50',
      ),
    ]);

    const source = <T,>(result: PromiseSettledResult<T>) =>
      result.status === 'fulfilled'
        ? { value: result.value, error: null }
        : { value: null, error: getErrorMessage(result.reason) };

    setData({
      orders: source(ordersResult),
      stocks: source(stocksResult),
      alerts: alertsResult.status === 'fulfilled'
        ? { value: alertsResult.value.items, error: null }
        : { value: null, error: getErrorMessage(alertsResult.reason) },
    });
    setLastUpdated(new Date());
    setLoading(false);
  }, []);

  useEffect(() => {
    void fetchDashboard();
    const timer = window.setInterval(() => void fetchDashboard(), 15_000);
    return () => window.clearInterval(timer);
  }, [fetchDashboard]);

  const hourlyOrders = (() => {
    const now = new Date();
    return Array.from({ length: 12 }, (_, index) => {
      const hour = new Date(now);
      hour.setMinutes(0, 0, 0);
      hour.setHours(now.getHours() - 11 + index);
      const count = (data?.orders.value ?? []).filter((order) => {
        const createdAt = new Date(order.created_at);
        return (
          createdAt.getFullYear() === hour.getFullYear() &&
          createdAt.getMonth() === hour.getMonth() &&
          createdAt.getDate() === hour.getDate() &&
          createdAt.getHours() === hour.getHours()
        );
      }).length;
      return { label: formatTime(hour.toISOString()), count };
    });
  })();
  const maxHourlyCount = Math.max(...hourlyOrders.map((item) => item.count), 1);
  const orders = data?.orders.value ?? [];
  const stocks = data?.stocks.value ?? [];
  const alerts = data?.alerts.value ?? [];
  const lowStock = stocks.filter(
    (stock) => stock.available_quantity <= stock.reorder_threshold,
  );
  const orderTotalCents = orders.reduce((total, order) => total + order.total_cents, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#172033]">
            Vue d’ensemble
          </h1>
          <p className="mt-1 text-xs text-[#667085]">
            Données des services Commandes, Inventaire et Alertes, actualisées toutes les 15 secondes.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {lastUpdated && (
            <span className="text-xs text-[#667085]">
              Données consultées à {lastUpdated.toLocaleTimeString('fr-FR')}
            </span>
          )}
          <button
            type="button"
            onClick={() => void fetchDashboard()}
            disabled={loading}
            className="rounded-xl border border-[#E7EAF0] bg-white px-3.5 py-2 text-xs font-semibold text-[#344054] shadow-card hover:bg-[#F8FAFC] disabled:opacity-50"
          >
            {loading ? 'Actualisation…' : 'Actualiser'}
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="rounded-2xl border border-[#E7EAF0] bg-white p-8 text-sm text-[#667085]">
          Chargement des données…
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: 'Commandes chargées',
                value: data.orders.value
                  ? orders.length.toLocaleString('fr-FR')
                  : 'Indisponible',
                hint: data.orders.error || 'Jusqu’aux 200 dernières commandes',
              },
              {
                label: 'Montant cumulé chargé',
                value: data.orders.value ? formatEur(orderTotalCents) : 'Indisponible',
                hint: data.orders.error || 'Somme des commandes affichées',
              },
              {
                label: 'Emplacements sous le seuil',
                value: data.stocks.value
                  ? lowStock.length.toLocaleString('fr-FR')
                  : 'Indisponible',
                hint: data.stocks.error || `${stocks.length} emplacements consultés`,
              },
              {
                label: 'Alertes actives chargées',
                value: data.alerts.value
                  ? alerts.length.toLocaleString('fr-FR')
                  : 'Indisponible',
                hint: data.alerts.error || 'Jusqu’aux 50 alertes les plus récentes',
              },
            ].map((metric) => (
              <article key={metric.label} className="rounded-2xl border border-[#E7EAF0] bg-white p-5 shadow-card">
                <div className="text-xs text-[#667085]">{metric.label}</div>
                <div className="mt-3 font-mono text-2xl font-bold text-[#172033]">{metric.value}</div>
                <div className="mt-2 text-[11px] text-[#98A2B3]">{metric.hint}</div>
              </article>
            ))}
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <section className="rounded-2xl border border-[#E7EAF0] bg-white p-5 shadow-card">
              <h2 className="text-base font-bold text-[#172033]">
                Commandes par heure
              </h2>
              <p className="mt-1 text-xs text-[#667085]">
                Échantillon des commandes chargées, sur les 12 dernières heures.
              </p>
              {!data.orders.value ? (
                <p className="py-8 text-sm text-[#991B1B]" role="alert">
                  {data.orders.error}
                </p>
              ) : orders.length === 0 ? (
                <p className="py-8 text-sm text-[#667085]">Aucune commande à représenter.</p>
              ) : (
                <div className="mt-6 flex h-48 items-end gap-2 border-b border-[#E7EAF0] pb-2 sm:gap-3">
                  {hourlyOrders.map((item) => (
                    <div key={item.label} className="flex h-full flex-1 flex-col items-center justify-end">
                      <div
                        title={`${item.label} : ${item.count}`}
                        style={{ height: `${(item.count / maxHourlyCount) * 100}%` }}
                        className={`w-full max-w-[32px] rounded-t-md ${
                          item.count ? 'bg-[#2563EB]' : 'bg-[#E0E7FF]'
                        }`}
                      />
                      <span className="mt-2 font-mono text-[9px] text-[#98A2B3]">
                        {item.label}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-[#E7EAF0] bg-white p-5 shadow-card">
              <h2 className="text-base font-bold text-[#172033]">
                Stocks à réapprovisionner
              </h2>
              <div className="mt-4 space-y-3">
                {!data.stocks.value ? (
                  <p className="py-6 text-sm text-[#991B1B]" role="alert">
                    {data.stocks.error}
                  </p>
                ) : null}
                {data.stocks.value && lowStock.length === 0 ? (
                  <p className="py-6 text-sm text-[#667085]">
                    Aucun emplacement chargé n’est sous son seuil de réapprovisionnement.
                  </p>
                ) : null}
                {lowStock.length === 0 ? (
                  null
                ) : (
                  lowStock.slice(0, 8).map((stock) => (
                    <div
                      key={`${stock.product_id}-${stock.warehouse_id}`}
                      className="flex items-center justify-between gap-4 border-b border-[#F1F2F4] pb-3 last:border-0"
                    >
                      <div>
                        <div className="text-sm font-semibold text-[#172033]">
                          Produit #{stock.product_id}
                        </div>
                        <div className="text-xs text-[#667085]">
                          Emplacement #{stock.warehouse_id}
                        </div>
                      </div>
                      <div className="text-right font-mono text-xs">
                        <div>{stock.available_quantity} disponibles</div>
                        <div className="text-[#98A2B3]">Seuil : {stock.reorder_threshold}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-[#E7EAF0] bg-white p-5 shadow-card xl:col-span-2">
              <h2 className="text-base font-bold text-[#172033]">Alertes actives</h2>
              <div className="mt-4 divide-y divide-[#F1F2F4]">
                {!data.alerts.value ? (
                  <p className="py-6 text-sm text-[#991B1B]" role="alert">
                    {data.alerts.error}
                  </p>
                ) : alerts.length === 0 ? (
                  <p className="py-6 text-sm text-[#667085]">Aucune alerte active.</p>
                ) : (
                  alerts.slice(0, 8).map((alert) => (
                    <article key={alert.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                      <div>
                        <h3 className="text-sm font-semibold text-[#172033]">{alert.title}</h3>
                        <p className="mt-1 text-xs text-[#667085]">{alert.message}</p>
                      </div>
                      <span className="text-xs text-[#98A2B3]">
                        {new Date(alert.occurred_at).toLocaleString('fr-FR')}
                      </span>
                    </article>
                  ))
                )}
              </div>
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
