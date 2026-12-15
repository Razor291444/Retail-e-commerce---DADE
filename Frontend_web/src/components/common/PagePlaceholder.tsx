import React from 'react';
import { PageHeader } from './PageHeader';
import { StatusBadge } from './StatusBadge';
import { Surface } from './Surface';

export interface PlaceholderMetric {
  label: string;
  value: string;
  hint: string;
}

interface PagePlaceholderProps {
  title: string;
  subtitle: string;
  endpointContract?: string;
  statusLabel?: string;
  metrics?: PlaceholderMetric[];
  children?: React.ReactNode;
}

export const PagePlaceholder: React.FC<PagePlaceholderProps> = ({
  title,
  subtitle,
  endpointContract,
  statusLabel = 'API non disponible',
  metrics = [],
  children,
}) => (
  <section className="space-y-5">
    <Surface>
      <PageHeader
        title={title}
        eyebrow="Centre de pilotage"
        description={subtitle}
        actions={
          <>
            <StatusBadge status={statusLabel} />
            {endpointContract ? (
              <code className="rounded-lg bg-neutral-soft px-3 py-2 font-mono text-[11px] text-neutral">
                {endpointContract}
              </code>
            ) : null}
          </>
        }
      />
    </Surface>

    {metrics.length > 0 && (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map((metric, index) => (
          <article key={metric.label} className="surface metric-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="text-xs font-medium text-muted">
                {metric.label}
              </div>
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-brand-soft text-xs font-semibold text-brand">
                {['01', '02', '03', '04'][index % 4]}
              </span>
            </div>
            <div className="mt-3 font-mono text-3xl font-semibold tracking-tight text-subtle">
              {metric.value}
            </div>
            <div className="mt-1 text-[11px] text-subtle">{metric.hint}</div>
          </article>
        ))}
      </div>
    )}

    {children}
  </section>
);
