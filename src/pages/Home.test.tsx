import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Home from './Home';
import { db } from '../offline/db';
import { supabase } from '../lib/supabase';
import { todayBerlin, addDays } from '../learning/leitner';
import { syncAll } from '../offline/sync';

vi.mock('../offline/sync', () => ({ syncAll: vi.fn() }));

const mocks = vi.hoisted(() => ({
  role: 'learner' as string | null,
  roleError: false,
  count: 2 as number | null,
  countError: false,
  signOut: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } }),
      signOut: mocks.signOut,
    },
    from: vi.fn((table: string) => {
      if (table === 'profiles') {
        return { select: () => ({ eq: () => ({ single: async () =>
          mocks.roleError ? { data: null, error: new Error('offline') } : { data: { role: mocks.role }, error: null } }) }) };
      }
      return { select: () => ({ eq: () => ({ eq: async () =>
        mocks.countError ? { count: null, error: new Error('offline') } : { count: mocks.count, error: null } }) }) };
    }),
  },
}));

const card = (id: string, law_id: string, status: 'active' | 'hidden_report' = 'active') => ({
  id, law_id, kind: 'wissen' as const, front: 'F', back: 'B', explanation: '', norm_ref: '', status, updated_at: '2026-01-01',
});

async function seed() {
  await Promise.all([db.categories.clear(), db.laws.clear(), db.cards.clear(), db.progress.clear(), db.reviewDays.clear(), db.pendingReviews.clear(), db.pendingReports.clear()]);
  await db.categories.bulkPut([{ id: 'c1', name: 'Strafrecht', sort: 1 }, { id: 'c2', name: 'Polizeirecht', sort: 2 }]);
  await db.laws.bulkPut([
    { id: 'l1', category_id: 'c1', short_name: 'StGB', full_name: 'StGB', status: 'active', sort: 1 },
    { id: 'l2', category_id: 'c2', short_name: 'PolG', full_name: 'PolG', status: 'active', sort: 1 },
    { id: 'l3', category_id: 'c2', short_name: 'X', full_name: 'X', status: 'pending_generation', sort: 2 },
  ]);
  await db.cards.bulkPut([
    card('k1', 'l1'), card('k2', 'l1'), card('k3', 'l1'), card('k4', 'l1'), card('k5', 'l1', 'hidden_report'),
    card('k6', 'l2'), card('k7', 'l2'), card('k8', 'l3'),
  ]);
  const p = (card_id: string, box: 1 | 2 | 3 | 4 | 5) => ({ card_id, box, due_on: '2026-01-01', last_reviewed_at: '2026-01-01T00:00:00Z' });
  await db.progress.bulkPut([p('k1', 1), p('k2', 1), p('k3', 4), p('k6', 5), p('k5', 2)]);
  const today = todayBerlin(new Date());
  await db.reviewDays.bulkPut([today, addDays(today, -1), addDays(today, -2)].map(day => ({ day })));
}

describe('Home', () => {
  beforeEach(async () => {
    mocks.role = 'learner'; mocks.roleError = false; mocks.count = 2; mocks.countError = false;
    mocks.signOut.mockReset().mockResolvedValue({ error: null });
    vi.mocked(syncAll).mockReset().mockResolvedValue({ ok: true });
    window.location.hash = '';
    await seed();
  });

  it('shows per-category box counts, streak, hint and start link', async () => {
    render(<Home />);
    const c1 = await screen.findByRole('group', { name: 'Strafrecht' });
    expect(c1).toHaveTextContent('Fach 1: 2');
    expect(c1).toHaveTextContent('Fach 4: 1');
    expect(c1).toHaveTextContent('Fach 2: 0');
    expect(c1).toHaveTextContent('neu: 1');
    const c2 = screen.getByRole('group', { name: 'Polizeirecht' });
    expect(c2).toHaveTextContent('Fach 5: 1');
    expect(c2).toHaveTextContent('neu: 1');
    expect(await screen.findByText('3 Tage in Folge')).toBeInTheDocument();
    expect(screen.getByText('Lernhilfe – maßgeblich ist der Gesetzestext.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Lernen starten' })).toHaveAttribute('href', '#/session/neu');
    expect(screen.queryByRole('link', { name: /Verwaltung/ })).not.toBeInTheDocument();
  });

  it('updates after a sync changes local data', async () => {
    render(<Home />);
    const c1 = await screen.findByRole('group', { name: 'Strafrecht' });
    expect(c1).toHaveTextContent('neu: 1');
    await db.progress.put({ card_id: 'k4', box: 2, due_on: '2026-01-01', last_reviewed_at: '2026-01-01T00:00:00Z' });
    await waitFor(() => expect(c1).toHaveTextContent('neu: 0'));
    expect(c1).toHaveTextContent('Fach 2: 1');
  });

  it('shows zero and singular streak texts', async () => {
    await db.reviewDays.clear();
    const { unmount } = render(<Home />);
    expect(await screen.findByText('Heute noch nicht gelernt')).toBeInTheDocument();
    unmount();
    await db.reviewDays.put({ day: todayBerlin(new Date()) });
    render(<Home />);
    expect(await screen.findByText('1 Tag in Folge')).toBeInTheDocument();
  });

  it('shows Verwaltung with open report counter for admin', async () => {
    mocks.role = 'admin';
    render(<Home />);
    const link = await screen.findByRole('link', { name: /Verwaltung/ });
    expect(link).toHaveAttribute('href', '#/admin');
    await waitFor(() => expect(within(link).getByText('2')).toBeInTheDocument());
  });

  it('shows Verwaltung without counter when count fails', async () => {
    mocks.role = 'admin'; mocks.countError = true;
    render(<Home />);
    const link = await screen.findByRole('link', { name: /Verwaltung/ });
    await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('reports'));
    expect(link).toHaveTextContent(/^Verwaltung$/);
  });

  it('does not crash when role lookup fails', async () => {
    mocks.roleError = true;
    render(<Home />);
    expect(await screen.findByRole('link', { name: 'Lernen starten' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Verwaltung/ })).not.toBeInTheDocument();
  });

  it('signs out after syncing', async () => {
    const order: string[] = [];
    vi.mocked(syncAll).mockImplementation(async () => { order.push('sync'); return { ok: true }; });
    mocks.signOut.mockImplementation(async () => { order.push('signOut'); return { error: null }; });
    const confirm = vi.spyOn(window, 'confirm');
    render(<Home />);
    fireEvent.click(await screen.findByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalled());
    expect(order).toEqual(['sync', 'signOut']);
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('warns about reviews that could not be sent and lets the learner cancel', async () => {
    vi.mocked(syncAll).mockResolvedValue({ ok: false });
    await db.pendingReviews.add({ client_id: 'r1', card_id: 'k1', known: true, reviewed_at: 'x', box: 2, due_on: 'y' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<Home />);
    fireEvent.click(await screen.findByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0][0]).toMatch('Es gibt noch nicht übertragene Bewertungen');
    expect(mocks.signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalled());
    confirm.mockRestore();
  });

  it('falls back to local sign-out and shows an error if that fails too', async () => {
    mocks.signOut.mockResolvedValueOnce({ error: new Error('offline') });
    render(<Home />);
    fireEvent.click(await screen.findByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' }));
    expect(screen.queryByRole('alert')).toBeNull();

    mocks.signOut.mockReset().mockResolvedValue({ error: new Error('kaputt') });
    fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Abmelden fehlgeschlagen');
  });
});
