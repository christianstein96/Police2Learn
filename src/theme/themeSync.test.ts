import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseTheme, getTheme, initTheme, THEME_KEY } from './theme';
import { syncTheme, type ThemeBackend, type ThemeRow } from './themeSync';

function backend(row: ThemeRow | null, userId: string | null = 'u1') {
  const b = {
    getUserId: vi.fn(async () => userId),
    fetchTheme: vi.fn(async () => row),
    saveTheme: vi.fn(async () => undefined),
  } satisfies ThemeBackend;
  return b;
}

describe('syncTheme', () => {
  beforeEach(() => { localStorage.clear(); initTheme(); });

  it('applies the stored choice from another device', async () => {
    const b = backend({ palette: 'anthrazit', mode: 'dunkel', updated_at: '2027-01-01T10:00:00+00:00' });
    expect(await syncTheme(b)).toBe(true);
    expect(getTheme()).toMatchObject({ palette: 'anthrazit', mode: 'dunkel', dirty: false, userId: 'u1' });
    expect(document.documentElement.dataset.palette).toBe('anthrazit');
    expect(JSON.parse(localStorage.getItem(THEME_KEY)!).palette).toBe('anthrazit');
    expect(b.saveTheme).not.toHaveBeenCalled();
  });

  it('pushes a newer unsaved local choice', async () => {
    chooseTheme({ palette: 'gruen' }, 'u1');
    const b = backend({ palette: 'bordeaux', mode: 'hell', updated_at: '2020-01-01T00:00:00+00:00' });
    await syncTheme(b);
    expect(b.saveTheme).toHaveBeenCalledWith('u1', expect.objectContaining({ palette: 'gruen', mode: 'system' }));
    expect(getTheme()).toMatchObject({ palette: 'gruen', dirty: false });
  });

  it('a newer server choice beats an older unsaved local one', async () => {
    chooseTheme({ palette: 'gruen' }, 'u1');
    const b = backend({ palette: 'bordeaux', mode: 'hell', updated_at: '2999-01-01T00:00:00+00:00' });
    await syncTheme(b);
    expect(b.saveTheme).not.toHaveBeenCalled();
    expect(getTheme()).toMatchObject({ palette: 'bordeaux', mode: 'hell', dirty: false });
  });

  it('never pushes the unsaved choice of another user', async () => {
    chooseTheme({ palette: 'gruen' }, 'someone-else');
    const b = backend(null);
    await syncTheme(b);
    expect(b.saveTheme).not.toHaveBeenCalled();
  });

  it('keeps the local choice and reports failure when offline', async () => {
    chooseTheme({ palette: 'gruen' }, 'u1');
    const b = backend(null);
    b.fetchTheme.mockRejectedValue(new Error('offline'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await syncTheme(b)).toBe(false);
    expect(getTheme()).toMatchObject({ palette: 'gruen', dirty: true });
  });

  it('does nothing while signed out', async () => {
    const b = backend(null, null);
    expect(await syncTheme(b)).toBe(false);
    expect(b.fetchTheme).not.toHaveBeenCalled();
  });
});
