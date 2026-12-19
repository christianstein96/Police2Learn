import 'fake-indexeddb/auto';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import Summary from './Summary';
import { db } from '../offline/db';
import type { Review, SessionResult } from '../lib/types';

const card = (id: string, law_id = 'l1') => ({
  id, law_id, kind: 'wissen' as const, front: `Frage ${id}`, back: `Antwort ${id}`,
  explanation: '', norm_ref: '', status: 'active' as const, updated_at: '2026-01-01',
});
const rev = (id: string, known: boolean): Review => ({
  client_id: `r-${id}`, card_id: id, known, reviewed_at: 'x', box: 1, due_on: 'y',
});
const config = { lawIds: ['l1', 'l2'], minutes: 15, format: 'mix' as const };

function Probe({ name }: { name: string }) {
  const loc = useLocation();
  return <p data-testid="probe">{name}:{JSON.stringify(loc.state)}</p>;
}

function renderSummary(state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/auswertung', state }]}>
      <Routes>
        <Route path="/auswertung" element={<Summary />} />
        <Route path="/session" element={<Probe name="session" />} />
        <Route path="/" element={<Probe name="home" />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  sessionStorage.clear();
  await Promise.all([db.cards.clear(), db.laws.clear(), db.categories.clear()]);
  await db.categories.bulkPut([{ id: 'c1', name: 'Eingriffsrecht', sort: 1 }, { id: 'c2', name: 'Strafrecht', sort: 2 }]);
  await db.laws.bulkPut([
    { id: 'l1', category_id: 'c1', short_name: 'A', full_name: 'A', status: 'active', sort: 1 },
    { id: 'l2', category_id: 'c2', short_name: 'B', full_name: 'B', status: 'active', sort: 2 },
  ]);
  const ids = ['a1', 'a2', 'a3', 'a4', 'a5'];
  await db.cards.bulkPut([...ids.map(i => card(i)), card('b1', 'l2'), card('b2', 'l2'), card('b3', 'l2'), card('b4', 'l2'), card('b5', 'l2')]);
  sessionStorage.setItem('sessionConfig', JSON.stringify(config));
});

// 10 reviews, 7 known: a1-a4 known, a5 not; b1-b3 known, b4,b5 not
const result: SessionResult = {
  startedAt: 's', endedAt: 'e',
  reviews: [
    ...['a1', 'a2', 'a3', 'a4'].map(i => rev(i, true)), rev('a5', false),
    ...['b1', 'b2', 'b3'].map(i => rev(i, true)), rev('b4', false), rev('b5', false),
  ],
};

describe('Summary', () => {
  it('shows totals, category table and failed cards', async () => {
    renderSummary({ result });
    expect(await screen.findByText('7 von 10 gewusst (70 %)')).toBeInTheDocument();
    expect(await screen.findByText('Eingriffsrecht')).toBeInTheDocument();
    expect(screen.getByText('4/5')).toBeInTheDocument();
    expect(screen.getByText('3/5')).toBeInTheDocument();
    expect(await screen.findByText('Frage a5')).toBeInTheDocument();
    expect(screen.queryByText('Antwort a5')).toBeNull();
    fireEvent.click(screen.getByText('Frage a5'));
    expect(screen.getByText('Antwort a5')).toBeInTheDocument();
  });

  it('retry starts session with failed card ids and same config', async () => {
    renderSummary({ result });
    fireEvent.click(await screen.findByRole('button', { name: 'Nochmal nur die Fehler' }));
    const p = await screen.findByTestId('probe');
    const state = JSON.parse(p.textContent!.replace('session:', ''));
    expect(state.config).toEqual(config);
    expect(state.cardIds.sort()).toEqual(['a5', 'b4', 'b5']);
  });

  it('goes home', async () => {
    renderSummary({ result });
    fireEvent.click(await screen.findByRole('button', { name: 'Zur Startseite' }));
    expect((await screen.findByTestId('probe')).textContent).toContain('home');
  });

  it('falls back to sessionStorage', async () => {
    sessionStorage.setItem('lastSessionResult', JSON.stringify(result));
    renderSummary();
    expect(await screen.findByText('7 von 10 gewusst (70 %)')).toBeInTheDocument();
  });

  it('redirects home without result', async () => {
    renderSummary();
    expect((await screen.findByTestId('probe')).textContent).toContain('home');
  });

  it('zero reviews: no percentage, no retry', async () => {
    renderSummary({ result: { reviews: [], startedAt: 's', endedAt: 'e' } });
    expect(await screen.findByText('Keine Karten bewertet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nochmal nur die Fehler' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Zur Startseite' })).toBeInTheDocument();
  });

  it('unknown card counts under Sonstige and is omitted from list', async () => {
    renderSummary({ result: { ...result, reviews: [rev('gone', false), rev('a1', true)] } });
    await waitFor(() => expect(screen.getByText('Sonstige')).toBeInTheDocument());
    expect(screen.getByText('1 von 2 gewusst (50 %)')).toBeInTheDocument();
    expect(screen.queryByText(/Frage gone/)).toBeNull();
  });
});
