import React, { useCallback, useEffect, useState } from 'react';
import { ApiError, httpClient } from '../api/httpClient';
import { graphqlClient } from '../api/graphqlClient';

interface StockPage {
  total: number;
}

interface AlertPage {
  items: unknown[];
}

interface ProductPage {
  totalCount: number;
}

interface SourceSnapshot {
  available: boolean;
  count: number | null;
  error: string | null;
}

interface ObservabilitySnapshot {
  orders: SourceSnapshot;
  inventory: SourceSnapshot;
  alerts: SourceSnapshot;
  catalog: SourceSnapshot;
}

const CATALOG_COUNT_QUERY = `
  query ActiveProductCount {
    products(filter: { status: ACTIVE }, limit: 1, offset: 0) {
      totalCount
    }
  }
`;

function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Session expirée. Reconnectez-vous.';
    if (error.status === 403) return 'Votre compte ne permet pas de consulter cette source.';
    if (error.status === 404) return 'La source demandée est introuvable.';
    if (error.status === 429) return 'Trop de requêtes. Patientez avant de réessayer.';
    if (error.status >= 500) return 'Le service est momentanément indisponible.';
  }
  return 'Impossible de joindre cette source. Réessayez.';
}

async function captureSource<T>(
  request: Promise<T>,
  count: (data: T) => number,
): Promise<SourceSnapshot> {
  try {
    return { available: true, count: count(await request), error: null };
  } catch (error) {
    return { available: false, count: null, error: getErrorMessage(error) };
  }
}

const formatCount = (value: number | null) =>
  value === null ? '—' : value.toLocaleString('fr-FR');

export function ObservabilityPage() {
  const [snapshot, setSnapshot] = useState<ObservabilitySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);

  const refresh = useCallback(async () => {
    const [orders, inventory, alerts, catalog] = await Promise.all([
      captureSource(
        httpClient.get<unknown[]>('/api/orders?limit=200'),
        (items) => items.length,
      ),
      captureSource(
        httpClient.get<StockPage>('/api/inventory?limit=1&offset=0'),
        (page) => page.total,
      ),
      captureSource(
        httpClient.get<AlertPage>('/api/alerts?active_only=true&limit=50'),
        (page) => page.items.length,
      ),
      captureSource(
        graphqlClient.request<{ products: ProductPage }>(CATALOG_COUNT_QUERY),
        (data) => data.products.totalCount,
      ),
    ]);

    setSnapshot({ orders, inventory, alerts, catalog });
    setLastChecked(new Date());
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const sources = snapshot
    ? [
        {
          name: 'Catalogue',
          description: 'Produits actifs',
          data: snapshot.catalog,
        },
        {
          name: 'Commandes',
          description: 'Commandes récentes chargées (maximum 200)',
          data: snapshot.orders,
        },
        {
          name: 'Inventaire',
          description: 'Emplacements de stock enregistrés',
          data: snapshot.inventory,
        },
        {
          name: 'Alertes',
          description: 'Alertes actives chargées (maximum 50)',
          data: snapshot.alerts,
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#172033]">
            Observabilité plateforme
          </h1>
          <p className="mt-1 text-sm text-[#667085]">
            Disponibilité et volumes vérifiés auprès des APIs réelles.
            Actualisation automatique toutes les 15 secondes.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {lastChecked ? (
            <span className="text-xs text-[#667085]">
              Dernière vérification à {lastChecked.toLocaleTimeString('fr-FR')}
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="rounded-xl border border-[#E7EAF0] bg-white px-3.5 py-2 text-xs font-semibold text-[#344054] shadow-card hover:bg-[#F8FAFC] disabled:opacity-50"
          >
            {loading ? 'Vérification…' : 'Actualiser'}
          </button>
        </div>
      </div>

      {loading && !snapshot ? (
        <div className="rounded-2xl border border-[#E7EAF0] bg-white p-8 text-sm text-[#667085]">
          Vérification des sources…
        </div>
      ) : null}

      {snapshot ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {sources.map((source) => (
              <article
                key={source.name}
                className="rounded-2xl border border-[#E7EAF0] bg-white p-5 shadow-card"
              >
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-[#344054]">{source.name}</h2>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${
                      source.data.available
                        ? 'bg-[#ECFDF3] text-[#027A48]'
                        : 'bg-[#FEF3F2] text-[#B42318]'
                    }`}
                  >
                    {source.data.available ? 'Disponible' : 'Indisponible'}
                  </span>
                </div>
                <div className="mt-4 font-mono text-2xl font-bold text-[#172033]">
                  {formatCount(source.data.count)}
                </div>
                <p className="mt-2 text-xs text-[#667085]">{source.description}</p>
                {source.data.error ? (
                  <p className="mt-3 text-xs text-[#B42318]" role="alert">
                    {source.data.error}
                  </p>
                ) : null}
              </article>
            ))}
          </div>

          <section className="rounded-2xl border border-[#E7EAF0] bg-white p-5 shadow-card">
            <h2 className="text-sm font-semibold text-[#172033]">
              Mesures techniques
            </h2>
            <p className="mt-2 text-sm text-[#667085]">
              {/* Latence p95, débit HTTP et retard Kafka ne sont pas présentés :
              Prometheus n’est pas démarré dans la configuration Compose actuelle.
              Les volumes ci-dessus proviennent des APIs, pas de données simulées. */}
            </p>
          </section>
        </>
      ) : null}
    </div>
  );
}
