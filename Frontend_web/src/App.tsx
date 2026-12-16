import React, { useEffect, useState } from 'react';
import { AppShell, UserRole, WebRoute } from './components/common/AppShell';
import { DashboardPage } from './pages/DashboardPage';
import { OrdersPage } from './pages/OrdersPage';
import { CatalogPage } from './pages/CatalogPage';
import { LogisticsPage } from './pages/LogisticsPage';
import { ObservabilityPage } from './pages/ObservabilityPage';
import { Button } from './components/common/Button';
import { TextField } from './components/common/TextField';
import {
  clearAuthTokens,
  getStoredAccessToken,
  httpClient,
  refreshStoredSession,
  storeAuthTokens,
} from './api/httpClient';

interface JwtClaims {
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

function readValidStoredAccessToken(): string | null {
  const token = getStoredAccessToken();
  const claims = parseJwt(token);
  if (
    token &&
    (!claims?.roles?.length ||
      !claims.exp ||
      claims.exp * 1000 <= Date.now())
  ) {
    clearAuthTokens();
    return null;
  }
  return token;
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
  const [route, setRoute] = useState<WebRoute>(readLocationRoute);
  const [token, setToken] = useState<string | null>(readValidStoredAccessToken);
  const [authMode, setAuthMode] = useState<'password' | 'otp'>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [phone, setPhone] = useState('+33612345678');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const onLocationChange = () => setRoute(readLocationRoute());
    const onSessionExpired = () => {
      setToken(null);
      setAuthError('Votre session a expiré. Reconnectez-vous.');
    };
    window.addEventListener('hashchange', onLocationChange);
    window.addEventListener('popstate', onLocationChange);
    window.addEventListener('remarket:session-expired', onSessionExpired);
    return () => {
      window.removeEventListener('hashchange', onLocationChange);
      window.removeEventListener('popstate', onLocationChange);
      window.removeEventListener('remarket:session-expired', onSessionExpired);
    };
  }, []);

  const navigate = (next: WebRoute) => {
    window.history.pushState(null, '', `/${next}`);
    setRoute(next);
  };

  const claims = parseJwt(token);
  const primaryRole: UserRole | null = claims?.roles?.[0] ?? null;
  const allowedRoles: Record<WebRoute, UserRole[]> = {
    dashboard: ['admin', 'catalog_manager', 'analyst', 'logistics'],
    orders: ['admin', 'analyst', 'logistics'],
    catalog: ['admin', 'catalog_manager', 'analyst', 'logistics'],
    logistics: ['admin', 'analyst', 'logistics'],
    observability: ['admin', 'analyst'],
  };
  const hasRouteAccess =
    !!claims?.roles?.some((role) => allowedRoles[route].includes(role)) &&
    (!claims.exp || claims.exp * 1000 > Date.now());

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await httpClient.post<{
        access_token: string;
        refresh_token?: string;
      }>('/auth/login', { email, password });
      storeAuthTokens(res.access_token, res.refresh_token);
      setToken(res.access_token);
    } catch (err: any) {
      setAuthError(
        err?.status === 401
          ? 'Email ou mot de passe incorrect.'
          : err?.status === 429
          ? 'Trop de tentatives. Patientez avant de réessayer.'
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
          ? 'Trop de demandes de code. Patientez avant de réessayer.'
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
      storeAuthTokens(res.access_token, res.refresh_token);
      setToken(res.access_token);
    } catch (err: any) {
      setAuthError(
        err?.status === 429
          ? 'Trop de codes incorrects. Demandez un nouveau code plus tard.'
          : 'Code SMS invalide ou expiré.'
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    const storedRefreshToken =
      localStorage.getItem('remarket.refresh_token') ??
      localStorage.getItem('refresh_token');
    let revokeFailed = false;
    if (storedRefreshToken) {
      try {
        const refreshed = await refreshStoredSession();
        const currentRefreshToken =
          localStorage.getItem('remarket.refresh_token') ??
          localStorage.getItem('refresh_token');
        if (!refreshed || !currentRefreshToken) {
          revokeFailed = true;
        } else {
          await httpClient.post('/auth/logout', {
            refresh_token: currentRefreshToken,
          });
        }
      } catch {
        revokeFailed = true;
      }
    }
    clearAuthTokens();
    setToken(null);
    if (revokeFailed) {
      setAuthError('Vous êtes déconnecté, mais la révocation de la session côté serveur a échoué.');
    }
  };

  if (!token) {
    return (
      <div className="auth-shell flex min-h-screen items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-[#E7EAF0] bg-white p-6 shadow-raised sm:p-8">
          <div className="mb-7 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-2xl bg-blue-600 text-lg font-bold text-white shadow-lg shadow-blue-200">
                M
              </span>
              <div>
                <h1 className="text-lg font-semibold tracking-tight text-[#172033]">
                  Market
                </h1>
                <p className="text-xs text-[#667085]">Espace opérations</p>
              </div>
            </div>
            <span className="rounded-full bg-[#EEF4FF] px-2.5 py-1 text-[10px] font-semibold text-[#2459C4]">
              Espace sécurisé
            </span>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-xl bg-[#F2F4F7] p-1">
            <button
              type="button"
              onClick={() => setAuthMode('password')}
              className={`rounded-md py-1.5 text-xs font-semibold ${
                authMode === 'password'
                  ? 'bg-white text-[#172033] shadow-sm'
                  : 'text-[#667085] hover:text-[#344054]'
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
            <div className="mb-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs leading-relaxed text-[#991B1B]">
              {authError}
            </div>
          )}

          {authMode === 'password' ? (
            <form onSubmit={handlePasswordLogin} className="space-y-3">
              <TextField
                type="email"
                label="Email professionnel"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <TextField
                type={passwordVisible ? 'text' : 'password'}
                label="Mot de passe"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pr-20"
              />
              <button
                type="button"
                onClick={() => setPasswordVisible((visible) => !visible)}
                aria-label={passwordVisible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                className="text-xs font-semibold text-blue-700 underline underline-offset-2"
              >
                {passwordVisible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
              </button>
              <Button
                type="submit"
                disabled={authLoading}
                loading={authLoading}
                className="w-full"
              >
                Se connecter
              </Button>
            </form>
          ) : (
            <div className="space-y-3">
              <TextField
                type="tel"
                label="Numéro mobile"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="font-mono"
              />
              <Button
                type="button"
                disabled={authLoading}
                onClick={handleRequestOtp}
                variant="secondary"
                className="w-full"
              >
                Envoyer un code SMS
              </Button>
              {otpSent && (
                <form onSubmit={handleVerifyOtp} className="space-y-3 pt-2">
                  <TextField
                    type="text"
                    label="Code SMS à 6 chiffres"
                    maxLength={6}
                    inputMode="numeric"
                    placeholder="Code à 6 chiffres"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    className="text-center font-mono text-lg tracking-widest"
                  />
                  <Button
                    type="submit"
                    disabled={authLoading}
                    loading={authLoading}
                    className="w-full"
                  >
                    Vérifier le code OTP
                  </Button>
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
      onLogout={handleLogout}
    >
      {!hasRouteAccess ? (
        <section
          className="surface mx-auto max-w-2xl p-6"
          role="alert"
          aria-labelledby="access-denied-title"
        >
          <p className="font-mono text-xs font-semibold uppercase tracking-wide text-danger">
            Accès limité
          </p>
          <h1 id="access-denied-title" className="mt-2 text-xl font-semibold text-ink">
            Accès non autorisé
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Votre session est expirée ou le rôle associé au compte ne permet pas
            d’ouvrir cette page. Connectez-vous avec un compte autorisé ou
            choisissez une page disponible dans la navigation.
          </p>
        </section>
      ) : (
        <>
          {route === 'dashboard' && <DashboardPage />}
          {route === 'orders' && <OrdersPage userRole={primaryRole} />}
          {route === 'catalog' && <CatalogPage userRole={primaryRole} />}
          {route === 'logistics' && <LogisticsPage userRole={primaryRole} />}
          {route === 'observability' && <ObservabilityPage />}
        </>
      )}
    </AppShell>
  );
}

function readLocationRoute(): WebRoute {
  const hashRoute = readHashRoute();
  const rawPath = window.location.pathname
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  const valid: WebRoute[] = [
    'dashboard',
    'orders',
    'catalog',
    'logistics',
    'observability',
  ];
  if (valid.includes(rawPath as WebRoute)) return rawPath as WebRoute;
  return hashRoute;
}

export default App;