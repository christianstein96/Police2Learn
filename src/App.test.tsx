import { render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import App from './App';
import { supabase } from './lib/supabase';
import { registerSyncTriggers } from './offline/sync';

vi.mock('./offline/sync', () => ({ registerSyncTriggers: vi.fn() }));

vi.mock('./lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
    },
  },
}));

describe('App', () => {
  beforeEach(() => {
    window.location.hash = '';
    vi.mocked(registerSyncTriggers).mockReset();
  });

  it('keeps invite route reachable when signed out', async () => {
    window.location.hash = '#/einladung/abc';
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Einladung' })).toBeInTheDocument();
    expect(registerSyncTriggers).not.toHaveBeenCalled();
  });

  it('registers sync triggers while signed in and unsubscribes on sign-out', async () => {
    const unsub = vi.fn();
    vi.mocked(registerSyncTriggers).mockReturnValue(unsub);
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { user: { id: 'u' } } },
    } as never);
    const { unmount } = render(<App />);
    await waitFor(() => expect(registerSyncTriggers).toHaveBeenCalledWith(supabase));
    unmount();
    expect(unsub).toHaveBeenCalled();
  });

  it('renders login when signed out', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Anmelden' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/login');
  });
});
