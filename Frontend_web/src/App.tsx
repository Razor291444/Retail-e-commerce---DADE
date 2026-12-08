import React, { useEffect, useState } from 'react';
import { AppShell, UserRole, WebRoute } from './components/common/AppShell';
import { DashboardPage } from './pages/DashboardPage';
import { OrdersPage } from './pages/OrdersPage';
import { CatalogPage } from './pages/CatalogPage';
import { LogisticsPage } from './pages/LogisticsPage';
import { ObservabilityPage } from './pages/ObservabilityPage';
import { httpClient } from './api/httpClient';

interface JwtClaims {
  sub?: string;
  roles?: UserRole[];
  exp?: number;
}

function parseJwt(token: string | null): JwtClaims | null {
  if (!token) return null;
  try {
    const payload = token.split('.')[1];
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(normalized));
  } catch {
    return null;
  }
}

function readHashRoute(): WebRoute {
  const raw = window.location.hash.replace(/^#\/?/, '') as WebRoute;
  const valid: WebRoute[] = [
    'dashboard',
    'orders',
    'catalog',
    'logistics',
    'observability',
  ];
  return valid.includes(raw) ? raw : 'catalog';
}

export function App() {
  const [route, setRoute] = useState<WebRoute>(readHashRoute);
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem('access_token')
  );
  const [authMode, setAuthMode] = useState<'password' | 'otp'>('password');
  const [email, setEmail] = useState('admin@market.test');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('+33612345678');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const onHashChange = () => setRoute(readHashRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = (next: WebRoute) => {
    window.location.hash = `#/${next}`;
    setRoute(next);
  };

  const claims = parseJwt(token);
  const primaryRole: UserRole | null = claims?.roles?.[0] ?? null;

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await httpClient.post<{
        access_token: string;
        refresh_token?: string;
      }>('/auth/login', { email, password });
      localStorage.setItem('access_token', res.access_token);
      if (res.refresh_token) {
        localStorage.setItem('refresh_token', res.refresh_token);
      }
      setToken(res.access_token);
    } catch (err: any) {
      setAuthError(
        err?.status === 401
          ? 'Identifiants invalides (HTTP 401).'
          : err?.status === 429
          ? 'Trop de tentatives de connexion (HTTP 429 Rate Limit).'
          : err?.message || 'Erreur réseau lors de la connexion.'
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleRequestOtp = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await httpClient.post('/auth/otp/request', { phone_number: phone });
      setOtpSent(true);
    } catch (err: any) {
      setAuthError(
        err?.status === 429
          ? 'Limite SMS atteinte (HTTP 429).'
          : err?.message || "Impossible d'envoyer le code OTP."
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await httpClient.post<{
        access_token: string;
        refresh_token?: string;
      }>('/auth/otp/verify', { phone_number: phone, code: otpCode });
      localStorage.setItem('access_token', res.access_token);
      if (res.refresh_token) {
        localStorage.setItem('refresh_token', res.refresh_token);
      }
      setToken(res.access_token);
    } catch (err: any) {
      setAuthError(
        err?.status === 429
          ? 'Code bloqué après 3 tentatives erronées (HTTP 429).'
          : 'Code SMS OTP invalide ou expiré (HTTP 401).'
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    setToken(null);
  };

  if (!token) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F6F3] p-4">
        <div className="w-full max-w-md rounded-2xl border border-[#E2E4E9] bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h1 className="text-xl font-semibold text-[#1A1D23]">
              Market Back-Office
            </h1>
            <span className="rounded-full bg-[#DBEAFE] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#1D4ED8]">
              JWT RS256
            </span>
          </div>

          <div className="mb-4 grid grid-cols-2 gap-2 rounded-lg bg-[#F3F4F6] p-1">
            <button
              type="button"
              onClick={() => setAuthMode('password')}
              className={`rounded-md py-1.5 text-xs font-semibold ${
                authMode === 'password'
                  ? 'bg-white text-[#1A1D23] shadow-xs'
                  : 'text-[#6B7280]'
              }`}
            >
              Mot de passe
            </button>
            <button
              type="button"
              onClick={() => setAuthMode('otp')}
              className={`rounded-md py-1.5 text-xs font-semibold ${
                authMode === 'otp'
                  ? 'bg-white text-[#1A1D23] shadow-xs'
                  : 'text-[#6B7280]'
              }`}
            >
              SMS OTP
            </button>
          </div>

          {authError && (
            <div className="mb-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
              {authError}
            </div>
          )}

          {authMode === 'password' ? (
            <form onSubmit={handlePasswordLogin} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#374151]">
                  Email professionnel
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#374151]">
                  Mot de passe
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={authLoading}
                className="w-full rounded-lg bg-[#2563EB] py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                {authLoading ? 'Connexion...' : 'Se connecter (POST /v1/auth/login)'}
              </button>
            </form>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#374151]">
                  Numéro mobile
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 font-mono text-sm"
                />
              </div>
              <button
                type="button"
                disabled={authLoading}
                onClick={handleRequestOtp}
                className="w-full rounded-lg border border-[#2563EB] bg-white py-2 text-xs font-semibold text-[#2563EB]"
              >
                Envoyer code SMS (POST /v1/auth/otp/request)
              </button>
              {otpSent && (
                <form onSubmit={handleVerifyOtp} className="space-y-3 pt-2">
                  <input
                    type="text"
                    maxLength={6}
                    inputMode="numeric"
                    placeholder="Code à 6 chiffres"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-center font-mono text-lg tracking-widest"
                  />
                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full rounded-lg bg-[#2563EB] py-2.5 text-sm font-semibold text-white"
                  >
                    Vérifier le code OTP
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <AppShell
      activeRoute={route}
      onNavigate={navigate}
      userRole={primaryRole}
      userSub={claims?.sub ?? null}
      onLogout={handleLogout}
    >
      {route === 'dashboard' && <DashboardPage />}
      {route === 'orders' && <OrdersPage userRole={primaryRole} />}
      {route === 'catalog' && <CatalogPage userRole={primaryRole} />}
      {route === 'logistics' && <LogisticsPage userRole={primaryRole} />}
      {route === 'observability' && <ObservabilityPage />}
    </AppShell>
  );
}

export default App;