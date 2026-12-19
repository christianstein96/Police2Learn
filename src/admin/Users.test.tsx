import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Users from './Users';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  users: [] as Row[],
  inserts: [] as { table: string; row: Row }[],
  deletes: [] as { table: string; filters: [string, unknown][] }[],
  invoked: [] as { name: string; body: Record<string, unknown> }[],
  invokeResult: null as string | null,
  n: 0,
  failDelete: false,
}));

vi.mock('../auth/invoke', () => ({
  GENERIC_ERROR: 'Es ist ein Fehler aufgetreten. Bitte später erneut versuchen.',
  invokeFunction: async (name: string, body: Record<string, unknown>) => {
    h.invoked.push({ name, body });
    if (!h.invokeResult) h.users = h.users.filter((u) => u.id !== body.user_id);
    return h.invokeResult;
  },
}));

vi.mock('../lib/supabase', () => {
  function builder(table: string) {
    const filters: [string, unknown][] = [];
    let ins: Row | null = null;
    let del = false;
    const matches = (r: Row) => filters.every(([c, v]) => (v === null ? r[c] == null : r[c] === v));
    const run = () => {
      if (ins) {
        const row = { token: `tok-${++h.n}`, created_at: '2026-12-19T10:00:00Z', used_at: null, ...ins };
        h.inserts.push({ table, row });
        h.tables[table].push(row);
        return { data: { token: row.token }, error: null };
      }
      if (del) {
        h.deletes.push({ table, filters: [...filters] });
        if (h.failDelete) return { data: null, error: new Error('fail') };
        const gone = h.tables[table].filter(matches);
        h.tables[table] = h.tables[table].filter((r) => !matches(r));
        return { data: gone.map((r) => ({ token: r.token })), error: null };
      }
      return { data: h.tables[table].filter(matches).map((r) => ({ ...r })), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (r: Row) => { ins = r; return b; },
      delete: () => { del = true; return b; },
      eq: (c: string, v: unknown) => { filters.push([c, v]); return b; },
      is: (c: string, v: unknown) => { filters.push([c, v]); return b; },
      order: () => b,
      single: () => b,
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    };
    return b;
  }
  return {
    supabase: {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
      from: (t: string) => builder(t),
      rpc: async () => ({ data: h.users, error: null }),
    },
  };
});

const LINK_BASE = `${location.origin}${import.meta.env.BASE_URL}`;

beforeEach(() => {
  h.tables = {
    invites: [{ token: 'open1', label: 'Max', created_at: '2026-12-01T10:00:00Z', used_at: null }],
    password_resets: [],
  };
  h.users = [
    { id: 'u1', display_name: 'Admin', email: 'admin@x.de', created_at: '2026-11-01T10:00:00Z', role: 'admin', invite_label: null },
    { id: 'u2', display_name: 'Anna', email: 'anna@x.de', created_at: '2026-12-02T10:00:00Z', role: 'learner', invite_label: 'Anna K.' },
  ];
  h.inserts = [];
  h.deletes = [];
  h.invoked = [];
  h.invokeResult = null;
  h.n = 0;
  h.failDelete = false;
});

describe('Users', () => {
  it('lists open invites and users without learning progress', async () => {
    render(<Users />);
    expect(await screen.findByText('Anna')).toBeInTheDocument();
    expect(screen.getByText(/anna@x\.de/)).toBeInTheDocument();
    expect(screen.getByText(/über Einladung „Anna K\.“/)).toBeInTheDocument();
    expect(screen.getByText('Max')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zurückziehen' })).toBeInTheDocument();
    expect(screen.queryByText(/Lernstand|Fortschritt/)).toBeNull();
  });

  it('creates an invite and shows link with copy and WhatsApp share', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<Users />);
    await screen.findByText('Anna');
    await userEvent.type(screen.getByLabelText('Für wen?'), 'Berta');
    await userEvent.click(screen.getByRole('button', { name: 'Einladung erstellen' }));
    const link = `${LINK_BASE}#/einladung/tok-1`;
    expect(await screen.findByText(link)).toBeInTheDocument();
    expect(h.inserts[0]).toMatchObject({ table: 'invites', row: { label: 'Berta', created_by: 'u1' } });
    const wa = screen.getByRole('link', { name: 'Per WhatsApp teilen' });
    const text = `Hallo! Hier ist deine persönliche Einladung zur Lern-App für Rechtsgrundlagen. Der Link funktioniert nur einmal: ${link}`;
    expect(wa).toHaveAttribute('href', 'https://wa.me/?text=' + encodeURIComponent(text));
    expect(wa).toHaveAttribute('target', '_blank');
    expect(wa).toHaveAttribute('rel', expect.stringContaining('noopener'));
    await userEvent.click(screen.getByRole('button', { name: 'Kopieren' }));
    expect(writeText).toHaveBeenCalledWith(link);
    expect(await screen.findByText('Kopiert')).toBeInTheDocument();
  });

  it('withdraws an open invite', async () => {
    render(<Users />);
    await userEvent.click(await screen.findByRole('button', { name: 'Zurückziehen' }));
    await waitFor(() => expect(h.deletes[0]).toMatchObject({ table: 'invites', filters: [['token', 'open1'], ['used_at', null]] }));
    await waitFor(() => expect(screen.queryByText('Max')).toBeNull());
  });

  it('keeps the error visible when withdrawing fails', async () => {
    h.failDelete = true;
    render(<Users />);
    await userEvent.click(await screen.findByRole('button', { name: 'Zurückziehen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Fehler');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('does not delete an invite used meanwhile and says so', async () => {
    render(<Users />);
    const btn = await screen.findByRole('button', { name: 'Zurückziehen' });
    h.tables.invites[0].used_at = '2026-12-19T09:00:00Z';
    await userEvent.click(btn);
    expect(await screen.findByRole('alert')).toHaveTextContent('Einladung wurde bereits verwendet.');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole('alert')).toHaveTextContent('Einladung wurde bereits verwendet.');
    expect(h.tables.invites).toHaveLength(1);
    expect(h.deletes[0].filters).toContainEqual(['used_at', null]);
  });

  it('creates a password link with WhatsApp text', async () => {
    render(<Users />);
    await screen.findByText('Anna');
    await userEvent.click(within(screen.getByText('Anna').closest('li')!).getByRole('button', { name: 'Passwort-Link erstellen' }));
    const link = `${LINK_BASE}#/passwort/tok-1`;
    expect(await screen.findByText(link)).toBeInTheDocument();
    expect(h.inserts[0]).toMatchObject({ table: 'password_resets', row: { user_id: 'u2' } });
    const text = `Hier ist dein Link zum Zurücksetzen des Passworts (7 Tage gültig, nur einmal nutzbar): ${link}`;
    expect(screen.getByRole('link', { name: 'Per WhatsApp teilen' })).toHaveAttribute(
      'href',
      'https://wa.me/?text=' + encodeURIComponent(text),
    );
  });

  it('removes a user after confirmation, never the own admin entry', async () => {
    render(<Users />);
    await screen.findByText('Anna');
    expect(screen.getAllByRole('button', { name: 'Entfernen' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Entfernen' }));
    expect(h.invoked).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Ja, entfernen' }));
    await waitFor(() => expect(h.invoked[0]).toEqual({ name: 'admin-delete-user', body: { user_id: 'u2' } }));
    await waitFor(() => expect(screen.queryByText('Anna')).toBeNull());
  });

  it('shows an error when removal fails', async () => {
    h.invokeResult = 'forbidden';
    render(<Users />);
    await userEvent.click(await screen.findByRole('button', { name: 'Entfernen' }));
    await userEvent.click(screen.getByRole('button', { name: 'Ja, entfernen' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(within(screen.getByRole('alert')).getByText(/Fehler/)).toBeInTheDocument();
  });
});
