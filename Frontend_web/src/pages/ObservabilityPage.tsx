import { PagePlaceholder } from '../components/common/PagePlaceholder';

const metrics = [
  { label: 'Latence p95', value: '—', hint: 'Métriques Prometheus non reçues' },
  { label: 'Taux d’erreur', value: '—', hint: 'Aucune fenêtre de mesure disponible' },
  { label: 'Débit', value: '—', hint: 'Flux Kafka non connecté' },
  { label: 'Consumer lag', value: '—', hint: 'Mesure indisponible' },
];

const services = [
  'API Gateway Traefik',
  'Authentification',
  'Catalogue',
  'Commandes',
  'Paiement',
  'Inventaire',
  'Pipeline Kafka',
];

export function ObservabilityPage() {
  return (
    <PagePlaceholder
      title="Observabilité plateforme"
      subtitle="État des services, latences et flux événementiels. Les indicateurs restent neutres tant que leur source n’est pas branchée."
      endpointContract="GET /health/ready · /metrics"
      statusLabel="API d’observabilité absente"
      metrics={metrics}
    >
      <section className="overflow-hidden rounded-2xl border border-[#E7EAF0] bg-white shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF0F4] px-5 py-4 md:px-6">
          <div>
            <h2 className="text-sm font-semibold text-[#172033]">
              Santé des composants
            </h2>
            <p className="mt-1 text-xs text-[#98A2B3]">
              État vérifié par la plateforme, sans sondes synthétiques.
            </p>
          </div>
          <span className="rounded-full bg-[#F2F4F7] px-2.5 py-1 text-[10px] font-semibold text-[#667085]">
            En attente des sondes
          </span>
        </div>
        <div className="grid gap-px bg-[#EEF0F4] sm:grid-cols-2 xl:grid-cols-3">
          {services.map((service) => (
            <div key={service} className="flex items-center justify-between gap-3 bg-white px-5 py-4">
              <span className="text-sm font-medium text-[#344054]">{service}</span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F2F4F7] px-2.5 py-1 text-[10px] font-medium text-[#667085]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#98A2B3]" />
                Non mesuré
              </span>
            </div>
          ))}
        </div>
      </section>
    </PagePlaceholder>
  );
}
