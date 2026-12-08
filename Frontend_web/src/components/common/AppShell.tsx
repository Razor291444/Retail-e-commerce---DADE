import React from 'react';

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
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    label: "Vue d'ensemble",
    allowedRoles: ['admin', 'catalog_manager', 'analyst', 'logistics'],
  },
  {
    id: 'orders',
    label: 'Commandes',
    allowedRoles: ['admin', 'analyst', 'logistics'],
  },
  {
    id: 'catalog',
    label: 'Catalogue',
    allowedRoles: ['admin', 'catalog_manager', 'analyst', 'logistics'],
  },
  {
    id: 'logistics',
    label: 'Logistique',
    allowedRoles: ['admin', 'analyst', 'logistics'],
  },
  {
    id: 'observability',
    label: 'Observabilité',
    allowedRoles: ['admin', 'analyst'],
  },
];

interface AppShellProps {
  activeRoute: WebRoute;
  onNavigate: (route: WebRoute) => void;
  userRole: UserRole | null;
  userSub: string | null;
  onLogout: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeRoute,
  onNavigate,
  userRole,
  userSub,
  onLogout,
  children,
}) => {
  return (
    <div className="min-h-screen bg-[#F7F6F3] text-[#1A1D23] md:grid md:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="flex flex-col justify-between bg-[#12151C] px-3.5 py-5 text-[#E7E9EE]">
        <div>
          <div className="mb-6 flex items-center justify-between px-2">
            <span className="text-lg font-semibold tracking-tight text-white">
              Market
            </span>
            <span className="rounded-full bg-[#1C2230] px-2.5 py-0.5 font-mono text-xs text-[#7FA6FF]">
              v1
            </span>
          </div>

          <nav className="space-y-1" aria-label="Navigation principale">
            {NAV_ITEMS.map((item) => {
              const allowed = !userRole || item.allowedRoles.includes(userRole);
              const isActive = activeRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!allowed}
                  onClick={() => allowed && onNavigate(item.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-medium transition ${
                    isActive
                      ? 'bg-[#1C2230] text-[#7FA6FF]'
                      : allowed
                      ? 'text-[#9CA3AF] hover:bg-[#181D28] hover:text-white'
                      : 'cursor-not-allowed text-[#4B5563] opacity-60'
                  }`}
                >
                  <span>{item.label}</span>
                  {!allowed && (
                    <span className="rounded bg-[#1F2937] px-1.5 py-0.5 font-mono text-[10px] text-[#9CA3AF]">
                      403
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="mt-8 border-t border-[#262B36] pt-3 text-xs leading-relaxed text-[#9CA3AF]">
          <div>Gateway Traefik :8080</div>
          <div>REST /v1 &amp; GraphQL</div>
          {userSub && (
            <div className="mt-2 truncate font-mono text-[11px] text-[#D1D5DB]">
              sub: {userSub}
            </div>
          )}
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E4E9] bg-white px-6 py-3.5">
          <div className="flex items-center gap-2 text-xs font-medium text-[#15803D]">
            <span className="inline-block h-2 w-2 rounded-full bg-[#16A34A]" />
            <span>Gateway connectée</span>
          </div>

          <div className="flex items-center gap-3">
            <span className="rounded-full bg-[#DBEAFE] px-3 py-1 font-mono text-xs font-semibold text-[#1D4ED8]">
              Rôle : {userRole ?? 'non authentifié'}
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="rounded-lg border border-[#E2E4E9] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#F9FAFB]"
            >
              Déconnexion
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-6">{children}</main>
      </div>
    </div>
  );
};