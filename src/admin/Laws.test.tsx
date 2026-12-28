import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Laws from './Laws';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  inserts: [] as { table: string; row: Row }[],
  insertError: null as { code?: string } | null,
  loadError: false,
  n: 0,
}));

vi.mock('../lib/supabase', () => {
  function builder(table: string) {
    let ins: Row | null = null;
    let from = 0;
    let to = Infinity;
    const run = () => {
      if (h.loadError && !ins) return { data: null, error: new Error('fail') };
      if (ins) {
        if (h.insertError) return { data: null, error: h.insertError };
        const row = { id: `new-${++h.n}`, ...ins };
        h.inserts.push({ table, row });
        h.tables[table].push(row);
        return { data: null, error: null };
      }
      return { data: h.tables[table].slice(from, to + 1).map((r) => ({ ...r })), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (r: Row) => { ins = r; return b; },
      order: () => b,
      range: (f: number, t: number) => { from = f; to = t; return b; },
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    };
    return b;
  }
  return { supabase: { from: (t: string) => builder(t) } };
});

beforeEach(() => {
  h.tables = {
    categories: [
      { id: 'c1', name: 'Strafrecht', sort: 1 },
      { id: 'c2', name: 'Polizeirecht', sort: 2 },
    ],
    laws: [
      { id: 'l1', category_id: 'c1', short_name: 'StGB', full_name: 'Strafgesetzbuch', status: 'active', sort: 1 },
      { id: 'l2', category_id: 'c1', short_name: 'StPO', full_name: 'Strafprozessordnung', status: 'pending_generation', sort: 2 },
    ],
    cards: [{ law_id: 'l1' }, { law_id: 'l1' }, { law_id: 'l1' }],
  };
  h.inserts = [];
  h.insertError = null;
  h.loadError = false;
  h.n = 0;
});

const PENDING = 'Karten werden bei der nächsten wöchentlichen Aktualisierung (sonntags) erstellt';

describe('Laws', () => {
  it('lists categories with laws, card count for active, hint for pending', async () => {
    render(<Laws />);
    const li = (await screen.findByText('StGB')).closest('li')!;
    expect(li).toHaveTextContent('3 Karten');
    expect(screen.getByRole('heading', { name: 'Polizeirecht' })).toBeInTheDocument();
    const pending = screen.getByText('StPO').closest('li')!;
    expect(within(pending).getByText(PENDING)).toBeInTheDocument();
    expect(pending).not.toHaveTextContent(/\d+ Karten/);
  });

  it('adds a category with sort = max + 1', async () => {
    render(<Laws />);
    await screen.findByText('StGB');
    await userEvent.type(screen.getByLabelText('Name der Oberkategorie'), '  Verkehrsrecht ');
    await userEvent.click(screen.getByRole('button', { name: 'Oberkategorie hinzufügen' }));
    await waitFor(() => expect(h.inserts[0]).toEqual({ table: 'categories', row: { id: 'new-1', name: 'Verkehrsrecht', sort: 3 } }));
    expect(await screen.findByRole('heading', { name: 'Verkehrsrecht' })).toBeInTheDocument();
  });

  it('adds a law as pending_generation with sort within category', async () => {
    render(<Laws />);
    await screen.findByText('StGB');
    await userEvent.selectOptions(screen.getByLabelText('Oberkategorie'), 'c1');
    await userEvent.type(screen.getByLabelText('Abkürzung'), ' OWiG ');
    await userEvent.type(screen.getByLabelText('Voller Name (optional)'), 'Ordnungswidrigkeitengesetz');
    await userEvent.click(screen.getByRole('button', { name: 'Gesetz hinzufügen' }));
    await waitFor(() =>
      expect(h.inserts[0].row).toMatchObject({
        category_id: 'c1', short_name: 'OWiG', full_name: 'Ordnungswidrigkeitengesetz', status: 'pending_generation', sort: 3,
      }),
    );
    const li = (await screen.findByText('OWiG')).closest('li')!;
    expect(within(li).getByText(PENDING)).toBeInTheDocument();
  });

  it('requires an abbreviation and a category', async () => {
    render(<Laws />);
    await screen.findByText('StGB');
    await userEvent.selectOptions(screen.getByLabelText('Oberkategorie'), 'c1');
    await userEvent.type(screen.getByLabelText('Abkürzung'), '   ');
    expect(screen.getByRole('button', { name: 'Gesetz hinzufügen' })).toBeDisabled();
  });

  it('rejects duplicate abbreviation case-insensitively without inserting', async () => {
    render(<Laws />);
    await screen.findByText('StGB');
    await userEvent.selectOptions(screen.getByLabelText('Oberkategorie'), 'c2');
    await userEvent.type(screen.getByLabelText('Abkürzung'), 'stgb');
    await userEvent.click(screen.getByRole('button', { name: 'Gesetz hinzufügen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Gibt es schon');
    expect(h.inserts).toHaveLength(0);
  });

  it('maps a server unique violation to Gibt es schon', async () => {
    h.insertError = { code: '23505' };
    render(<Laws />);
    await screen.findByText('StGB');
    await userEvent.selectOptions(screen.getByLabelText('Oberkategorie'), 'c2');
    await userEvent.type(screen.getByLabelText('Abkürzung'), 'NeuG');
    await userEvent.click(screen.getByRole('button', { name: 'Gesetz hinzufügen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Gibt es schon');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole('alert')).toHaveTextContent('Gibt es schon');
  });

  it('shows a generic error on other insert failures and on load failure', async () => {
    h.insertError = { code: 'XX' };
    render(<Laws />);
    await screen.findByText('StGB');
    await userEvent.type(screen.getByLabelText('Name der Oberkategorie'), 'X');
    await userEvent.click(screen.getByRole('button', { name: 'Oberkategorie hinzufügen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Fehler');
  });

  it('shows an error when loading fails', async () => {
    h.loadError = true;
    render(<Laws />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Fehler');
  });
});
