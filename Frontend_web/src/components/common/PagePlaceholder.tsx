import React from 'react';

export interface PlaceholderMetric {
  label: string;
  value: string;
  hint: string;
}

interface PagePlaceholderProps {
  title: string;
  subtitle: string;
  endpointContract: string;
  statusLabel?: string;
  metrics?: PlaceholderMetric[];
  children?: React.ReactNode;
}

export const PagePlaceholder: React.FC<PagePlaceholderProps> = ({
  title,
  subtitle,
  endpointContract,
  statusLabel = 'En attente du service backend',
  metrics = [],
  children,
}) => {
  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[#E2E4E9] bg-white p-5">
        <div>
          <h1 className="text-xl font-semibold text-[#1A1D23]">{title}</h1>
          <p className="mt-1 text-sm text-[#6B7280]">{subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-semibold text-[#B45309]">
            {statusLabel}
          </span>
          <code className="rounded-md bg-[#F3F4F6] px-2.5 py-1 font-mono text-xs text-[#374151]">
            {endpointContract}
          </code>
        </div>
      </header>

      {metrics.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {metrics.map((metric) => (
            <div
              key={metric.label}
              className="rounded-xl border border-[#E2E4E9] bg-white p-4"
            >
              <div className="text-xs text-[#6B7280]">{metric.label}</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-[#1A1D23]">
                {metric.value}
              </div>
              <div className="mt-1 text-xs text-[#6B7280]">{metric.hint}</div>
            </div>
          ))}
        </div>
      )}

      {children}
    </section>
  );
};