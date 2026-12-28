import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LastCheck from './LastCheck';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  failSelectTable: '' as string,
}));

// Kleiner Fake: select/eq/lt/not/order/limit auf In-Memory-Tabellen.
vi.mock('../lib/supabase', () => {
  function builder(table: string) {
    const tests: ((r: Row) => boolean)[] = [];
    let sort: { col: string; asc: boolean } | null = null;
    let max = Infinity;
    const run = () => {
      if (h.failSelectTable === table) return { data: null, error: new Error('fail') };
      const rows = (h.tables[table] ?? []).filter((r) => tests.every((t) => t(r))).map((r) => ({ ...r }));
      if (sort) {
        const { col, asc } = sort;
        rows.sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (asc ? 1 : -1));
      }
      return { data: rows.slice(0, max), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return b; },
      lt: (c: string, v: string) => { tests.push((r) => r[c] != null && String(r[c]) < v); return b; },
      not: (c: string) => { tests.push((r) => r[c] != null); return b; },
      order: (col: string, o?: { ascending?: boolean }) => { sort = { col, asc: o?.ascending ?? true }; return b; },
      limit: (n: number) => { max = n; return b; },
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        Promise.resolve(run()).then(res, rej),
    };
    return b;
  }
  return { supabase: { from: (t: string) => builder(t) } };
});

const NOW = new Date('2026-12-27T12:00:00.000Z');
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
const shown = (iso: string) =>
  new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const run = (scope: 'nacht' | 'bund', hours: number, extra: Row = {}): Row => ({
  id: `${scope}-${hours}`, scope, started_at: ago(hours + 0.5), finished_at: ago(hours),
  ok: 270, changed: 1, unchecked: 2, failed: false, error: null, ...extra,
});
const claude = (hours: number, extra: Row = {}): Row => ({
  id: `cl-${hours}`, ran_at: ago(hours), cards_fixed: 3, cards_released: 0,
  reports_unfounded: 1, cards_noted: 1, laws_built: 0, summary: null, ...extra,
});
const norm = (id: string, ref: string, extra: Row = {}): Row => ({
  id, ref, law_id: 'l1', source: 'bayern:BayPAG', check_status: 'ok', unchecked_since: null, stale: false, ...extra,
});

const view = () =>
  render(
    <MemoryRouter>
      <LastCheck now={NOW} />
    </MemoryRouter>,
  );
const section = async (name: string) => (await screen.findByRole('heading', { name })).parentElement!;

describe('LastCheck', () => {
  beforeEach(() => {
    h.failSelectTable = '';
    h.tables = {
      check_runs: [run('nacht', 10), run('bund', 7, { ok: 180, changed: 0, unchecked: 3 })],
      claude_runs: [claude(6)],
      norms: [],
      laws: [{ id: 'l1', short_name: 'PAG', auto_fix_note: null }],
      cards: [],
    };
  });

  it('shows one line for the latest finished weekly run with date and counters', async () => {
    h.tables.check_runs.push(
      run('bund', 31, { ok: 2 }),
      run('bund', 1, { finished_at: null, ok: null, changed: null, unchecked: null }),
      run('nacht', 2, { ok: 1 }),
    );
    view();
    expect(await screen.findByText(`Letzter Abgleich (wöchentlich): ${shown(ago(7))}`)).toBeInTheDocument();
    expect(screen.getByText('ok 180 · geändert 0 · ungeprüft 3')).toBeInTheDocument();
    expect(screen.queryByText(/nachts|Bundesprüfung/)).not.toBeInTheDocument();
    expect(screen.queryByText('ok 270 · geändert 1 · ungeprüft 2')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not alarm within 8 days (a weekly run is 7 days apart)', async () => {
    h.tables.check_runs = [run('bund', 7 * 24 + 23)];
    h.tables.claude_runs = [claude(7 * 24 + 23)];
    view();
    await screen.findByText(`Letzter Abgleich (wöchentlich): ${shown(ago(7 * 24 + 23))}`);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('alarms when the weekly run is older than 8 days', async () => {
    h.tables.check_runs = [run('nacht', 1), run('bund', 8 * 24 + 1)];
    view();
    expect(await screen.findByRole('alert')).toHaveTextContent('Abgleich seit über 8 Tagen nicht gelaufen');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('alarms when the Claude session is older than 8 days', async () => {
    h.tables.claude_runs = [claude(8 * 24 + 1)];
    view();
    expect(await screen.findByRole('alert')).toHaveTextContent('Claude-Sitzung seit über 8 Tagen nicht gelaufen');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('alarms for both when nothing has run', async () => {
    h.tables.check_runs = [];
    h.tables.claude_runs = [];
    view();
    await screen.findByText('Letzter Abgleich (wöchentlich): noch nie');
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual([
      'Abgleich seit über 8 Tagen nicht gelaufen',
      'Claude-Sitzung seit über 8 Tagen nicht gelaufen',
    ]);
  });

  it('shows the error of a failed run', async () => {
    h.tables.check_runs[1] = run('bund', 7, { failed: true, error: 'Notbremse: 12 von 90 geprüften Normen geändert' });
    view();
    expect(await screen.findByRole('alert')).toHaveTextContent('Notbremse: 12 von 90 geprüften Normen geändert');
  });

  it('lists norms unchecked for more than 8 days with law and reference', async () => {
    h.tables.norms = [
      norm('n1', 'Art. 13 PAG', { check_status: 'unchecked', unchecked_since: ago(9 * 24) }),
      norm('n2', 'Art. 14 PAG', { check_status: 'unchecked', unchecked_since: ago(5 * 24) }),
    ];
    view();
    const list = await section('Seit über 8 Tagen ungeprüft');
    expect(within(list).getByText('Art. 13 PAG (PAG)')).toBeInTheDocument();
    expect(within(list).queryByText(/Art\. 14/)).not.toBeInTheDocument();
  });

  it('lists a stale norm without unchecked_since, once', async () => {
    h.tables.norms = [
      norm('n1', '§ 1 StVO', { source: 'gii:stvo_2013', stale: true }),
      norm('n2', '§ 2 StVO', { source: 'gii:stvo_2013', stale: true, check_status: 'unchecked', unchecked_since: ago(9 * 24) }),
    ];
    view();
    const list = await section('Seit über 8 Tagen ungeprüft');
    expect(within(list).getByText('§ 1 StVO (PAG)')).toBeInTheDocument();
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
  });

  it('counts a stale norm with status ok as unchecked, not as ok, from every source', async () => {
    h.tables.norms = [
      norm('n1', '§ 1 StVO', { source: 'gii:stvo_2013', stale: true }),
      norm('n3', 'Art. 13 PAG', { source: 'bayern:BayPAG', stale: true }),
      // schon als ungeprüft gezählt: keine zweite Verschiebung
      norm('n2', '§ 2 StVO', { source: 'gii:stvo_2013', stale: true, check_status: 'unchecked' }),
    ];
    view();
    expect(await screen.findByText('ok 178 · geändert 0 · ungeprüft 5')).toBeInTheDocument();
  });

  it('summarises the last Claude session from its counters', async () => {
    h.tables.claude_runs = [claude(30, { cards_fixed: 9 }), claude(6)];
    view();
    expect(await screen.findByText('3 Karten korrigiert · 1 Meldung unbegründet · 1 Karte braucht dich')).toBeInTheDocument();
    expect(screen.getByText(`Letzte Claude-Sitzung: ${shown(ago(6))}`)).toBeInTheDocument();
  });

  it('uses singular and plural and adds released cards and built laws', async () => {
    h.tables.claude_runs = [
      claude(6, { cards_fixed: 1, reports_unfounded: 0, cards_noted: 2, cards_released: 4, laws_built: 1 }),
    ];
    view();
    expect(
      await screen.findByText(
        '1 Karte korrigiert · 0 Meldungen unbegründet · 2 Karten brauchen dich · 4 Karten freigeschaltet · 1 Gesetz erstellt',
      ),
    ).toBeInTheDocument();
  });

  it('lists cards and laws with a note, cards linking to their editor', async () => {
    h.tables.cards = [
      { id: 'c1', front: 'Frage Eins', auto_fix_note: 'konnte nicht automatisch korrigiert werden' },
      { id: 'c2', front: 'Frage Zwei', auto_fix_note: null },
    ];
    h.tables.laws.push({ id: 'l2', short_name: 'GewO', auto_fix_note: 'keine prüfbare amtliche Quelle' });
    view();
    const link = await screen.findByRole('link', { name: 'Frage Eins' });
    expect(link).toHaveAttribute('href', '/admin/karte/c1');
    expect(screen.getByText(/konnte nicht automatisch korrigiert werden/)).toBeInTheDocument();
    expect(screen.queryByText('Frage Zwei')).not.toBeInTheDocument();
    expect(screen.getByText('GewO').closest('li')).toHaveTextContent('GewO: keine prüfbare amtliche Quelle');
  });

  it('bundles cards hidden by the 7-day rule into one line per law', async () => {
    const note = 'Quelle seit 7 Tagen nicht prüfbar';
    h.tables.laws.push({ id: 'l2', short_name: 'StVO', auto_fix_note: null });
    h.tables.cards = [
      { id: 'c1', law_id: 'l1', front: 'Frage Eins', auto_fix_note: note },
      { id: 'c2', law_id: 'l1', front: 'Frage Zwei', auto_fix_note: note },
      { id: 'c3', law_id: 'l2', front: 'Frage Drei', auto_fix_note: note },
      { id: 'c4', law_id: 'l2', front: 'Frage Vier', auto_fix_note: 'konnte nicht automatisch korrigiert werden' },
    ];
    view();
    const list = await section('Karten mit Vermerk');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'PAG: 2 Karten ausgeblendet – Quelle seit 7 Tagen nicht prüfbar',
      'StVO: 1 Karte ausgeblendet – Quelle seit 7 Tagen nicht prüfbar',
      'Frage Vier: konnte nicht automatisch korrigiert werden',
    ]);
    expect(within(list).getByRole('link', { name: 'Frage Vier' })).toHaveAttribute('href', '/admin/karte/c4');
    expect(within(list).getAllByRole('link')).toHaveLength(1);
  });

  it('reports a load failure instead of claiming nothing ran', async () => {
    h.failSelectTable = 'check_runs';
    view();
    expect(await screen.findByRole('alert')).toHaveTextContent('Letzte Prüfung konnte nicht geladen werden.');
    expect(screen.queryByText(/nicht gelaufen/)).not.toBeInTheDocument();
  });
});
