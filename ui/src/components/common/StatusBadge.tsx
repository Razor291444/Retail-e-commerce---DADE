import React from 'react';

type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const statusTones: Record<string, StatusTone> = {
  ACTIVE: 'success',
  PAID: 'success',
  DELIVERED: 'success',
  PREPARING: 'info',
  PENDING: 'warning',
  'API NON DISPONIBLE': 'warning',
  PAYMENT_FAILED: 'danger',
  CANCELLED: 'neutral',
  INACTIVE: 'neutral',
  FAILED: 'danger',
};

const statusLabels: Record<string, string> = {
  ACTIVE: 'Actif',
  PAID: 'Payée',
  DELIVERED: 'Livrée',
  PREPARING: 'En préparation',
  PENDING: 'En cours',
  PAYMENT_FAILED: 'Paiement refusé',
  CANCELLED: 'Annulée',
  INACTIVE: 'Archivé',
  FAILED: 'Échec',
};

export function StatusBadge({ status }: { status: string }) {
  const key = status.trim().toUpperCase();
  const tone = statusTones[key] ?? 'neutral';
  return (
    <span className={`status-badge status-badge--${tone}`}>
      {statusLabels[key] ?? status}
    </span>
  );
}
