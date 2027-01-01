import { useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import Reports from './Reports';
import CardEditor from './CardEditor';
import Users from './Users';
import Laws from './Laws';
import LastCheck from './LastCheck';

type State = 'loading' | 'admin' | 'forbidden' | 'error';

export default function AdminLayout() {
  const [state, setState] = useState<State>('loading');

  useEffect(() => {
    let active = true;
    if (!navigator.onLine) {
      setState('error');
      return;
    }
    (async () => {
      try {
        const { data: s } = await supabase.auth.getSession();
        const uid = s.session?.user.id;
        if (!uid) throw new Error('no session');
        const { data, error } = await supabase.from('profiles').select('role').eq('id', uid).single();
        if (error || !data) throw error ?? new Error('no profile');
        if (active) setState(data.role === 'admin' ? 'admin' : 'forbidden');
      } catch {
        if (active) setState('error');
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  if (state === 'loading') return <main className="page"><p>Laden …</p></main>;
  if (state === 'forbidden') return <Navigate to="/" replace />;
  if (state === 'error') {
    return (
      <main className="page page-narrow">
        <div className="panel">
          <p>Verwaltung nur mit Internet</p>
          <Link to="/" className="btn">Zurück zur Startseite</Link>
        </div>
      </main>
    );
  }

  return (
    <main className="page admin">
      <div className="admin-head">
        <p className="eyebrow">Verwaltung</p>
        <nav className="tabs" aria-label="Verwaltung">
          <NavLink to="/admin" end>Übersicht</NavLink>
          <NavLink to="/admin/meldungen">Meldungen</NavLink>
          <NavLink to="/admin/nutzer">Nutzer</NavLink>
          <NavLink to="/admin/gesetze">Gesetze</NavLink>
          <Link to="/" className="tabs-back">Zurück zur Startseite</Link>
        </nav>
      </div>
      <Routes>
        <Route
          index
          element={
            <>
              <LastCheck />
              <Reports />
            </>
          }
        />
        <Route path="meldungen" element={<Reports />} />
        <Route path="karte/:id" element={<CardEditor />} />
        <Route path="nutzer" element={<Users />} />
        <Route path="gesetze" element={<Laws />} />
      </Routes>
    </main>
  );
}
