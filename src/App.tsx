import { useEffect, useState } from 'react';
import { HashRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { isAuthRetryableFetchError, type AuthError, type Session } from '@supabase/supabase-js';
import { AUTH_STORAGE_KEY, supabase } from './lib/supabase';
import { readStoredSession } from './auth/storedSession';
import Login from './auth/Login';
import Invite from './auth/Invite';
import ResetPassword from './auth/ResetPassword';
import Home from './pages/Home';
import SessionSetup from './pages/SessionSetup';
import LearnSession from './pages/Session';
import Summary from './pages/Summary';
import AdminLayout from './admin/AdminLayout';
import Settings from './pages/Settings';
import TopBar from './components/TopBar';
import { registerThemeSync } from './theme/themeSync';
import { setThemeUser } from './theme/theme';
import { bindLocalUser, registerSyncTriggers } from './offline/sync';

/** offline: session only read from storage because its access token could not be refreshed. */
interface AuthState { session: Session | null; offline: boolean }
const SIGNED_OUT: AuthState = { session: null, offline: false };
const RETRY_REFRESH_MS = 60_000;

function resolveInitial(session: Session | null, error: AuthError | null): AuthState {
  if (session) return { session, offline: false };
  if (error || !navigator.onLine) {
    const stored = readStoredSession(AUTH_STORAGE_KEY);
    if (stored) return { session: stored, offline: true };
  }
  return SIGNED_OUT;
}

/** Definitive rejection (e.g. revoked refresh token), as opposed to network trouble or 5xx. */
function isRejected(error: AuthError): boolean {
  if (isAuthRetryableFetchError(error)) return false;
  return error.status == null || (error.status >= 400 && error.status < 500);
}

function useAuth() {
  const [auth, setAuth] = useState<AuthState>(SIGNED_OUT);
  const [loading, setLoading] = useState(true);
  const [boundUser, setBoundUser] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      setAuth(resolveInitial(data.session, error));
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      // the initial state comes from getSession() above (incl. the offline fallback)
      if (event === 'INITIAL_SESSION') return;
      setAuth(next && event !== 'SIGNED_OUT' ? { session: next, offline: false } : SIGNED_OUT);
      setLoading(false);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  // offline fallback: refresh the token as soon as we are online; a rejected refresh is a real sign-out
  useEffect(() => {
    if (!auth.offline) return;
    let active = true;
    let running = false;
    const tryRefresh = async () => {
      if (running || !navigator.onLine) return;
      running = true;
      try {
        const { data, error } = await supabase.auth.refreshSession();
        if (!active) return;
        if (data.session) setAuth({ session: data.session, offline: false });
        else if (error && isRejected(error)) {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
          if (active) setAuth(SIGNED_OUT);
        }
      } catch {
        /* stay offline, retry later */
      } finally {
        running = false;
      }
    };
    window.addEventListener('online', tryRefresh);
    const timer = setInterval(tryRefresh, RETRY_REFRESH_MS);
    void tryRefresh();
    return () => {
      active = false;
      window.removeEventListener('online', tryRefresh);
      clearInterval(timer);
    };
  }, [auth.offline]);

  // local learning data belongs to one user: bind before anything reads or syncs it
  const userId = auth.session?.user.id ?? null;
  useEffect(() => {
    if (!userId) return;
    let active = true;
    bindLocalUser(userId)
      .catch(e => { console.warn('bindLocalUser failed', e); })
      .then(() => { if (active) setBoundUser(userId); });
    return () => { active = false; };
  }, [userId]);

  const bound = !!userId && boundUser === userId;
  // theme choices belong to the bound user, also in the offline fallback session (F1)
  useEffect(() => { setThemeUser(bound ? userId : null); }, [bound, userId]);
  const syncing = bound && !auth.offline;
  useEffect(() => {
    if (!syncing) return;
    const unsubscribe = registerSyncTriggers(supabase);
    const unsubscribeTheme = registerThemeSync(supabase);
    return () => { unsubscribe(); unsubscribeTheme(); };
  }, [syncing]);

  return { session: auth.session, loading: loading || (!!userId && !bound) };
}

/** Signed-in pages: top bar (home, admin for admins, settings gear) above the page. */
function Shell() {
  return (
    <>
      <TopBar />
      <Outlet />
    </>
  );
}

export default function App() {
  const { session, loading } = useAuth();
  if (loading) return <p className="loading">Laden …</p>;

  const guard = (element: JSX.Element) =>
    session ? element : <Navigate to="/login" replace />;

  return (
    <HashRouter>
      <Routes>
        <Route path="/login" element={session ? <Navigate to="/" replace /> : <Login />} />
        <Route path="/einladung/:token" element={<Invite />} />
        <Route path="/passwort/:token" element={<ResetPassword />} />
        <Route element={guard(<Shell />)}>
          <Route path="/" element={<Home />} />
          <Route path="/session/neu" element={<SessionSetup />} />
          <Route path="/session" element={<LearnSession />} />
          <Route path="/auswertung" element={<Summary />} />
          <Route path="/einstellungen" element={<Settings />} />
          <Route path="/admin/*" element={<AdminLayout />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </HashRouter>
  );
}
