import { useEffect, useState } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './lib/supabase';
import Login from './auth/Login';
import Invite from './auth/Invite';
import ResetPassword from './auth/ResetPassword';
import Home from './pages/Home';
import SessionSetup from './pages/SessionSetup';
import LearnSession from './pages/Session';
import Summary from './pages/Summary';
import AdminLayout from './admin/AdminLayout';
import { registerSyncTriggers } from './offline/sync';

function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setLoading(false);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const signedIn = !!session;
  useEffect(() => {
    if (!signedIn) return;
    const unsubscribe = registerSyncTriggers(supabase);
    return () => unsubscribe();
  }, [signedIn]);

  return { session, loading };
}

export default function App() {
  const { session, loading } = useAuth();
  if (loading) return <p>Laden …</p>;

  const guard = (element: JSX.Element) =>
    session ? element : <Navigate to="/login" replace />;

  return (
    <HashRouter>
      <Routes>
        <Route path="/login" element={session ? <Navigate to="/" replace /> : <Login />} />
        <Route path="/einladung/:token" element={<Invite />} />
        <Route path="/passwort/:token" element={<ResetPassword />} />
        <Route path="/" element={guard(<Home />)} />
        <Route path="/session/neu" element={guard(<SessionSetup />)} />
        <Route path="/session" element={guard(<LearnSession />)} />
        <Route path="/auswertung" element={guard(<Summary />)} />
        <Route path="/admin/*" element={guard(<AdminLayout />)} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </HashRouter>
  );
}
