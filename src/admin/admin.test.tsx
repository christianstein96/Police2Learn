import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminLayout from './AdminLayout';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  failUpdate: false,
  failUpdateTable: '' as string,
  failSelectTable: '' as string,
  updates: [] as { table: string; patch: Row; filters: [string, unknown][] }[],
}));

// Kleiner Fake: select/update/eq/in/order/single auf In-Memory-Tabellen.
vi.mock('../lib/supabase', () => {
  function builder(table: string) {
    const filters: [string, unknown][] = [];
    let patch: Row | null = null;
    let single = false;
    let columns: string[] | null = null;
    const matches = (r: Row) =>
      filters.every(([c, v]) => {
        if (Array.isArray(v)) return v.includes(r[c]);
        const op = v as { lt?: string; notNull?: boolean } | null;
        if (op?.notNull) return r[c] != null;
        if (op?.lt) return r[c] != null && String(r[c]) < op.lt;
        return r[c] === v;
      });
    const run = () => {
      if (patch) {
        h.updates.push({ table, patch, filters: [...filters] });
        if (h.failUpdate || h.failUpdateTable === table) return { data: null, error: new Error('fail') };
        h.tables[table].filter(matches).forEach((r) => Object.assign(r, patch));
        return { data: null, error: null };
      }
      if (h.failSelectTable === table) return { data: null, error: new Error('fail') };
      // wie PostgREST: nur die angefragten Spalten
      const rows = h.tables[table]
        .filter(matches)
        .map((r) => (columns ? Object.fromEntries(columns.map((c) => [c, r[c]])) : { ...r }));
      if (single) return { data: rows[0] ?? null, error: rows[0] ? null : new Error('none') };
      return { data: rows, error: null };
    };
    const b: Record<string, unknown> = {
      select: (cols?: string) => {
        if (cols && cols !== '*') columns = cols.split(',').map((c) => c.trim());
        return b;
      },
      update: (p: Row) => { patch = p; return b; },
      eq: (c: string, v: unknown) => { filters.push([c, v]); return b; },
      in: (c: string, v: unknown[]) => { filters.push([c, v]); return b; },
      order: () => b,
      lt: (c: string, v: string) => { filters.push([c, { lt: v }]); return b; },
      not: (c: string) => { filters.push([c, { notNull: true }]); return b; },
      limit: () => b,
      single: () => { single = true; return b; },
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        Promise.resolve(run()).then(res, rej),
    };
    return b;
  }
  return {
    supabase: {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
      from: (t: string) => builder(t),
    },
  };
});

function renderAdmin(path = '/admin') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<h1>Startseite</h1>} />
        <Route path="/admin/*" element={<AdminLayout />} />
      </Routes>
    </MemoryRouter>,
  );
}

function seed(role = 'admin') {
  h.tables = {
    profiles: [
      { id: 'u1', role, display_name: 'Admin' },
      { id: 'u2', role: 'learner', display_name: 'Anna' },
    ],
    cards: [
      { id: 'c1', law_id: 'l1', kind: 'wissen', front: 'Vorderseite Eins', back: 'Rück', explanation: 'Erkl', norm_ref: '§ 1', status: 'hidden_report' },
    ],
    reports: [
      { id: 'r1', card_id: 'c1', user_id: 'u2', text: 'Tippfehler', status: 'open', resolution: null, seen_by_admin: false, created_at: '2026-12-01T10:00:00Z' },
      { id: 'r2', card_id: 'c1', user_id: 'u2', text: 'Alt', status: 'fixed', resolution: 'Korrigiert vom Claude', seen_by_admin: true, created_at: '2026-11-01T10:00:00Z' },
    ],
    check_runs: [],
    claude_runs: [],
    norms: [{ id: 'n1', pending_hash: null, stale: false }],
    card_norms: [{ card_id: 'c1', norm_id: 'n1' }],
    laws: [],
  };
  h.failUpdate = false;
  h.failUpdateTable = '';
  h.failSelectTable = '';
  h.updates = [];
}

describe('Admin', () => {
  beforeEach(() => {
    seed();
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('redirects non-admins to the start page', async () => {
    seed('learner');
    renderAdmin();
    expect(await screen.findByRole('heading', { name: 'Startseite' })).toBeInTheDocument();
  });

  it('shows the last check box on the start page only', async () => {
    renderAdmin();
    expect(await screen.findByRole('heading', { name: 'Letzte Prüfung' })).toBeInTheDocument();
    cleanup();
    renderAdmin('/admin/meldungen');
    expect(await screen.findByText('Tippfehler')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Letzte Prüfung' })).not.toBeInTheDocument();
  });

  it('clears the auto fix note when a card is saved as active', async () => {
    h.tables.cards[0].auto_fix_note = 'konnte nicht automatisch korrigiert werden';
    renderAdmin('/admin/karte/c1');
    await userEvent.selectOptions(await screen.findByLabelText('Status'), 'active');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Gespeichert.')).toBeInTheDocument();
    expect(h.updates[0].patch).toHaveProperty('auto_fix_note', null);
    expect(screen.queryByRole('heading', { name: 'Letzte Prüfung' })).not.toBeInTheDocument();
  });

  // R16: Ein vom Admin ausgeblendeter Speicherstand trägt den Vermerk, damit ihn weder die nächtliche Prüfung
  // noch die wöchentliche Claude-Sitzung wieder freischaltet.
  it.each(['hidden_law_change', 'hidden_report'])('sets the admin note when a card is saved as %s', async (status) => {
    h.tables.cards[0].status = status;
    renderAdmin('/admin/karte/c1');
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Gespeichert.')).toBeInTheDocument();
    expect(h.updates[0].patch).toHaveProperty('auto_fix_note', 'Vom Admin ausgeblendet');
    expect(h.tables.cards[0].auto_fix_note).toBe('Vom Admin ausgeblendet');
  });

  it('sets the admin note when an active card is hidden', async () => {
    h.tables.cards[0].status = 'active';
    renderAdmin('/admin/karte/c1');
    await userEvent.selectOptions(await screen.findByLabelText('Status'), 'hidden_law_change');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Gespeichert.')).toBeInTheDocument();
    expect(h.tables.cards[0]).toMatchObject({ status: 'hidden_law_change', auto_fix_note: 'Vom Admin ausgeblendet' });
  });

  it('shows an offline notice', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    renderAdmin();
    expect(await screen.findByText('Verwaltung nur mit Internet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zurück zur Startseite' })).toBeInTheDocument();
  });

  it('lists reports with card, reporter, text and resolution', async () => {
    renderAdmin();
    expect(await screen.findByText('Tippfehler')).toBeInTheDocument();
    expect(screen.getAllByText('Vorderseite Eins')).toHaveLength(2);
    expect(screen.getAllByText(/Anna/)).toHaveLength(2);
    expect(screen.getByText(/Korrigiert vom Claude/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Nutzer' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Gesetze' })).toBeInTheDocument();
  });

  it('marks a report as seen when opened', async () => {
    renderAdmin('/admin/meldungen');
    await screen.findByText('Tippfehler');
    await userEvent.click(screen.getAllByRole('button', { name: 'Öffnen' })[0]);
    await waitFor(() => expect(h.tables.reports[0].seen_by_admin).toBe(true));
  });

  it('marks fixed: report fixed and card active', async () => {
    renderAdmin();
    await screen.findByText('Tippfehler');
    await userEvent.click(screen.getAllByRole('button', { name: 'Öffnen' })[0]);
    await userEvent.click(await screen.findByRole('button', { name: 'Als erledigt markieren' }));
    await waitFor(() => expect(h.tables.reports[0].status).toBe('fixed'));
    expect(h.tables.cards[0].status).toBe('active');
  });

  it('edits and saves a card', async () => {
    renderAdmin('/admin/karte/c1');
    const front = await screen.findByLabelText('Vorderseite');
    await userEvent.clear(front);
    await userEvent.type(front, 'Neu');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Gespeichert.')).toBeInTheDocument();
    expect(h.tables.cards[0].front).toBe('Neu');
  });

  it('validates required fields and shows save errors', async () => {
    renderAdmin('/admin/karte/c1');
    const front = await screen.findByLabelText('Vorderseite');
    await userEvent.clear(front);
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(/Vorderseite, Rückseite und Fundstelle/)).toBeInTheDocument();
    expect(h.updates).toHaveLength(0);
    await userEvent.type(front, 'X');
    h.failUpdate = true;
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Speichern fehlgeschlagen. Bitte erneut versuchen.')).toBeInTheDocument();
  });

  it('keeps the report open when the card update fails', async () => {
    h.failUpdateTable = 'cards';
    renderAdmin();
    await screen.findByText('Tippfehler');
    await userEvent.click(screen.getAllByRole('button', { name: 'Öffnen' })[0]);
    await userEvent.click(await screen.findByRole('button', { name: 'Als erledigt markieren' }));
    expect(await screen.findByText('Aktion fehlgeschlagen. Bitte erneut versuchen.')).toBeInTheDocument();
    expect(h.tables.reports[0].status).toBe('open');
  });

  it('does not reactivate a card hidden by a law change', async () => {
    h.tables.cards[0].status = 'hidden_law_change';
    renderAdmin();
    await screen.findByText('Tippfehler');
    await userEvent.click(screen.getAllByRole('button', { name: 'Öffnen' })[0]);
    await userEvent.click(await screen.findByRole('button', { name: 'Als erledigt markieren' }));
    await waitFor(() => expect(h.tables.reports[0].status).toBe('fixed'));
    expect(h.tables.cards[0].status).toBe('hidden_law_change');
  });

  async function markFirstFixed() {
    renderAdmin('/admin/meldungen');
    await screen.findByText('Tippfehler');
    await userEvent.click(screen.getAllByRole('button', { name: 'Öffnen' })[0]);
    await userEvent.click(await screen.findByRole('button', { name: 'Als erledigt markieren' }));
    await waitFor(() => expect(h.tables.reports[0].status).toBe('fixed'));
  }

  // M2: wie resolve_report in tools/daily/sql.mjs
  it.each([
    ['a pending norm', { pending_hash: 'abc' }],
    ['a stale norm', { stale: true }],
  ])('marks fixed with %s: card moves to hidden_law_change, not active', async (_label, patch) => {
    Object.assign(h.tables.norms[0], patch);
    await markFirstFixed();
    expect(h.tables.cards[0].status).toBe('hidden_law_change');
  });

  it('marks fixed while another report is open: card stays hidden_report', async () => {
    h.tables.reports.push({ id: 'r3', card_id: 'c1', user_id: 'u2', text: 'Noch ein Fehler', status: 'open', resolution: null, seen_by_admin: false, created_at: '2026-11-15T10:00:00Z' });
    await markFirstFixed();
    expect(h.tables.cards[0].status).toBe('hidden_report');
  });

  it('marks fixed: a note of the daily session keeps the card hidden', async () => {
    h.tables.cards[0].auto_fix_note = 'konnte nicht automatisch korrigiert werden';
    await markFirstFixed();
    expect(h.tables.cards[0].status).toBe('hidden_report');
  });

  it('marks fixed: the admin note from the editor does not block, the card becomes active without note', async () => {
    h.tables.cards[0].auto_fix_note = 'Vom Admin ausgeblendet';
    await markFirstFixed();
    expect(h.tables.cards[0]).toMatchObject({ status: 'active', auto_fix_note: null });
  });

  it('warns when card or profile queries fail', async () => {
    h.failSelectTable = 'cards';
    renderAdmin();
    expect(await screen.findByText('Meldungen konnten nicht vollständig geladen werden.')).toBeInTheDocument();
  });
});
