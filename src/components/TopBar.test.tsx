import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TopBar from './TopBar';
import { supabase } from '../lib/supabase';

const mocks = vi.hoisted(() => ({
  role: 'learner' as string | null,
  roleError: false,
  count: 2 as number | null,
  countError: false,
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } }) },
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

const renderBar = () => render(<MemoryRouter><TopBar /></MemoryRouter>);

describe('TopBar', () => {
  beforeEach(() => {
    mocks.role = 'learner'; mocks.roleError = false; mocks.count = 2; mocks.countError = false;
    vi.mocked(supabase.from).mockClear();
  });

  it('has the gear link to the settings and a home link', async () => {
    renderBar();
    expect(screen.getByRole('link', { name: 'Einstellungen' })).toHaveAttribute('href', '/einstellungen');
    expect(screen.getByRole('link', { name: /Recht lernen/ })).toHaveAttribute('href', '/');
    await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('profiles'));
    expect(screen.queryByRole('link', { name: /Verwaltung/ })).not.toBeInTheDocument();
  });

  it('shows Verwaltung with open report counter for admin', async () => {
    mocks.role = 'admin';
    renderBar();
    const link = await screen.findByRole('link', { name: /Verwaltung/ });
    expect(link).toHaveAttribute('href', '/admin');
    await waitFor(() => expect(within(link).getByText('2')).toBeInTheDocument());
  });

  it('shows Verwaltung without counter when count fails', async () => {
    mocks.role = 'admin'; mocks.countError = true;
    renderBar();
    const link = await screen.findByRole('link', { name: /Verwaltung/ });
    await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('reports'));
    expect(link).toHaveAccessibleName('Verwaltung');
  });

  it('hides Verwaltung when the role lookup fails (offline)', async () => {
    mocks.roleError = true;
    renderBar();
    await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('profiles'));
    expect(screen.queryByRole('link', { name: /Verwaltung/ })).not.toBeInTheDocument();
  });
});
