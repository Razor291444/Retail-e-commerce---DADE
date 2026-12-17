import React from 'react';
import { Button } from './Button';

export type WebRoute =
  | 'dashboard'
  | 'orders'
  | 'catalog'
  | 'logistics'
  | 'observability';

export type UserRole =
  | 'admin'
  | 'catalog_manager'
  | 'analyst'
  | 'logistics'
  | 'service_account'
  | 'customer';

interface NavItem {
  id: WebRoute;
  label: string;
  allowedRoles: UserRole[];
  icon: 'dashboard' | 'orders' | 'catalog' | 'logistics' | 'observability';
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    label: "Vue d'ensemble",
    allowedRoles: ['admin', 'catalog_manager', 'analyst', 'logistics'],
    icon: 'dashboard',
  },
  {
    id: 'orders',
    label: 'Commandes',
    allowedRoles: ['admin', 'analyst', 'logistics'],
    icon: 'orders',
  },
  {
    id: 'catalog',
    label: 'Catalogue',
    allowedRoles: ['admin', 'catalog_manager', 'analyst', 'logistics'],
    icon: 'catalog',
  },
  {
    id: 'logistics',
    label: 'Logistique',
    allowedRoles: ['admin', 'analyst', 'logistics'],
    icon: 'logistics',
  },
  {
    id: 'observability',
    label: 'Observabilité',
    allowedRoles: ['admin', 'analyst'],
    icon: 'observability',
  },
];

const ICON_PATHS: Record<NavItem['icon'], React.ReactNode> = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  orders: (
    <>
      <path d="M7 3h10l4 4v14H3V3h4Z" />
      <path d="M7 3v5h10V3M7 13h10M7 17h7" />
    </>
  ),
  catalog: (
    <>
      <path d="M4 4h16v16H4zM4 9h16M9 4v16" />
    </>
  ),
  logistics: (
    <>
      <path d="M3 6h11v11H3zM14 10h4l3 3v4h-7z" />
      <circle cx="7.5" cy="19" r="1.5" />
      <circle cx="17.5" cy="19" r="1.5" />
    </>
  ),
  observability: (
    <>
      <path d="M3 12h4l3-8 4 16 3-8h4" />
    </>
  ),
};

function NavIcon({ name }: { name: NavItem['icon'] }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {ICON_PATHS[name]}
    </svg>
  );
}

interface AppShellProps {
  activeRoute: WebRoute;
  onNavigate: (route: WebRoute) => void;
  userRole: UserRole | null;
  onLogout: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeRoute,
  onNavigate,
  userRole,
  onLogout,
  children,
}) => {
  return (
    <div className="app-shell bg-canvas text-ink md:grid md:grid-cols-[248px_minmax(0,1fr)]">
      <aside className="sidebar flex flex-col justify-between bg-nav-dark px-3.5 py-5 text-[#E7E9EE] md:overflow-y-auto">
        <div>
          <div className="sidebar-brand-row mb-7 flex items-center justify-between px-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-sm font-bold text-white shadow-lg shadow-blue-950/30">
                M
              </span>
              <span className="truncate text-base font-semibold tracking-tight text-white">
                Market<span className="text-blue-400">.</span>
              </span>
            </div>
            <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] font-semibold tracking-wide text-[#9CB8FF]">
              OPÉRATIONS
            </span>
          </div>

          <div className="mb-2 hidden px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 md:block">
            Espace de travail
          </div>
          <nav
            className="sidebar-nav flex gap-1 overflow-x-auto md:flex-col md:gap-1"
            aria-label="Navigation principale"
          >
            {NAV_ITEMS.map((item) => {
              const allowed = !userRole || item.allowedRoles.includes(userRole);
              const isActive = activeRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!allowed}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => allowed && onNavigate(item.id)}
                  className={`nav-link flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-sm font-medium transition ${
                    isActive
                      ? 'bg-white/10 text-white ring-1 ring-white/5'
                      : allowed
                      ? 'text-slate-400 hover:bg-white/5 hover:text-white'
                      : 'cursor-not-allowed text-slate-600 opacity-70'
                  }`}
                >
                  <span className="flex items-center gap-2.5 whitespace-nowrap">
                    <span className="nav-icon">
                      <NavIcon name={item.icon} />
                    </span>
                    <span>{item.label}</span>
                  </span>
                  {!allowed && (
                    <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                      Accès limité
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="mt-8 hidden border-t border-white/10 pt-4 text-xs leading-relaxed text-slate-500 md:block">
          <div className="font-medium text-slate-300">
            Plateforme ReMarket
          </div>
          <div className="mt-1">Gestion · Catalogue · Logistique</div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3.5 md:px-8">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-subtle">
              Market operations
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden text-right sm:block">
              <span className="block text-xs font-semibold text-ink">
                {userRole
                  ? {
                      admin: 'Administration',
                      catalog_manager: 'Gestion catalogue',
                      analyst: 'Analyse',
                      logistics: 'Logistique',
                      service_account: 'Service',
                      customer: 'Client',
                    }[userRole]
                  : 'Session'}
              </span>
              <span className="block text-[10px] text-subtle">
                Accès sécurisé
              </span>
            </span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={onLogout}
            >
              Déconnexion
            </Button>
          </div>
        </header>

        <main className="page-main mx-auto w-full max-w-[1440px] flex-1 p-5 md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
};