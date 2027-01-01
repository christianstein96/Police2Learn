import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseTheme, getTheme, initTheme, setThemeUser, THEME_KEY, type ThemeChoice } from './theme';
import { syncTheme, type SaveResult, type ThemeBackend, type ThemeRow } from './themeSync';

/** Fake server with the semantics of set_user_settings: server clock, compare-and-set on updated_at. */
function fakeServer(initial: ThemeRow | null = null, userId: string | null = 'u1') {
  let row = initial;
  let tick = 0;
  const serverTime = () => `2027-01-01T10:00:00.${String(++tick).padStart(6, '0')}+00:00`;
  const b = {
    getUserId: vi.fn(async () => userId),
    fetchTheme: vi.fn(async () => row),
    saveTheme: vi.fn(async (choice: ThemeChoice, base: string | null): Promise<SaveResult> => {
      if (row && base !== null && row.updated_at !== base) return { ...row, applied: false };
      row = { ...choice, updated_at: serverTime() };
      return { ...row, applied: true };
    }),
  } satisfies ThemeBackend;
  return { b, get row() { return row; }, set row(r: ThemeRow | null) { row = r; } };
}

describe('syncTheme', () => {
  beforeEach(() => { localStorage.clear(); initTheme(); });

  it('applies the stored choice from another device', async () => {
    const s = fakeServer({ palette: 'anthrazit', mode: 'dunkel', updated_at: '2027-01-01T09:00:00+00:00' });
    expect(await syncTheme(s.b)).toBe(true);
    expect(getTheme()).toMatchObject({ palette: 'anthrazit', mode: 'dunkel', dirty: false, userId: 'u1', serverAt: '2027-01-01T09:00:00+00:00' });
    expect(document.documentElement.dataset.palette).toBe('anthrazit');
    expect(JSON.parse(localStorage.getItem(THEME_KEY)!).palette).toBe('anthrazit');
    expect(s.b.saveTheme).not.toHaveBeenCalled();
  });

  it('saves an unsaved choice against the last row this device saw and keeps the server time', async () => {
    const s = fakeServer({ palette: 'bordeaux', mode: 'hell', updated_at: 'T0' });
    await syncTheme(s.b); // device now knows T0
    chooseTheme({ palette: 'gruen' }, 'u1');
    await syncTheme(s.b);
    expect(s.b.saveTheme).toHaveBeenLastCalledWith({ palette: 'gruen', mode: 'hell' }, 'T0');
    expect(s.row).toMatchObject({ palette: 'gruen' });
    expect(getTheme()).toMatchObject({ palette: 'gruen', dirty: false, serverAt: s.row!.updated_at });
  });

  it('device clocks do not matter: a server row "from the future" does not block a fresh choice', async () => {
    const s = fakeServer({ palette: 'bordeaux', mode: 'hell', updated_at: '2999-01-01T00:00:00+00:00' });
    await syncTheme(s.b);
    chooseTheme({ palette: 'gruen' }, 'u1');
    await syncTheme(s.b);
    expect(s.row!.palette).toBe('gruen');
    expect(getTheme()).toMatchObject({ palette: 'gruen', dirty: false });
  });

  it('a fresh tap wins even if another device saved since this one last synced (retry on the current row)', async () => {
    const s = fakeServer({ palette: 'bordeaux', mode: 'hell', updated_at: 'T0' });
    await syncTheme(s.b);
    s.row = { palette: 'anthrazit', mode: 'dunkel', updated_at: 'T1' }; // another device saved
    chooseTheme({ palette: 'gruen' }, 'u1');
    await syncTheme(s.b);
    expect(s.b.saveTheme).toHaveBeenCalledTimes(2);
    expect(s.b.saveTheme.mock.calls[0][1]).toBe('T0'); // refused
    expect(s.b.saveTheme.mock.calls[1][1]).toBe('T1'); // retried on the current row
    expect(s.row).toMatchObject({ palette: 'gruen', mode: 'hell' });
    expect(getTheme()).toMatchObject({ palette: 'gruen', dirty: false, serverAt: s.row!.updated_at });
  });

  it('a lost save response does not revert the next tap', async () => {
    const s = fakeServer({ palette: 'blau', mode: 'system', updated_at: 'T0' });
    await syncTheme(s.b);
    const realSave = s.b.saveTheme.getMockImplementation()!;
    s.b.saveTheme.mockImplementationOnce(async (c, base) => { await realSave(c, base); throw new Error('response lost'); });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    chooseTheme({ palette: 'gruen' }, 'u1');
    expect(await syncTheme(s.b)).toBe(false); // reached the server, answer lost
    chooseTheme({ palette: 'bordeaux' }, 'u1');
    await syncTheme(s.b);
    expect(s.row).toMatchObject({ palette: 'bordeaux' });
    expect(getTheme()).toMatchObject({ palette: 'bordeaux', dirty: false });
  });

  it('a tap during the start fetch is saved, the fetched row does not override it', async () => {
    const s = fakeServer({ palette: 'anthrazit', mode: 'dunkel', updated_at: 'T5' });
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const realFetch = s.b.fetchTheme.getMockImplementation()!;
    s.b.fetchTheme.mockImplementationOnce(async () => { await gate; return realFetch(); });
    const start = syncTheme(s.b);
    await Promise.resolve();
    chooseTheme({ palette: 'gruen' }, 'u1');
    const tap = syncTheme(s.b);
    release();
    await Promise.all([start, tap]);
    expect(s.row).toMatchObject({ palette: 'gruen' });
    expect(getTheme()).toMatchObject({ palette: 'gruen', dirty: false });
  });

  it('a stored row never overrides an unsaved tap (save fails -> stays local and dirty)', async () => {
    const s = fakeServer({ palette: 'anthrazit', mode: 'dunkel', updated_at: 'T0' });
    chooseTheme({ palette: 'gruen' }, 'u1');
    s.b.saveTheme.mockRejectedValue(new Error('offline'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await syncTheme(s.b);
    expect(getTheme()).toMatchObject({ palette: 'gruen', dirty: true });
  });

  it('a sync queued behind a failed run is not dropped', async () => {
    const s = fakeServer({ palette: 'blau', mode: 'system', updated_at: 'T0' });
    await syncTheme(s.b);
    let fail!: () => void;
    const gate = new Promise<void>(r => { fail = r; });
    s.b.saveTheme.mockImplementationOnce(async () => { await gate; throw new Error('timeout'); });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    chooseTheme({ palette: 'gruen' }, 'u1');
    const first = syncTheme(s.b);
    await Promise.resolve();
    chooseTheme({ palette: 'bordeaux' }, 'u1');
    const queued = syncTheme(s.b);
    fail();
    await Promise.all([first, queued]);
    expect(s.row).toMatchObject({ palette: 'bordeaux' });
    expect(getTheme()).toMatchObject({ palette: 'bordeaux', dirty: false });
  });

  it('follows a choice made in another tab (storage event)', () => {
    const other = { ...getTheme(), palette: 'bordeaux', mode: 'dunkel', dirty: false };
    localStorage.setItem(THEME_KEY, JSON.stringify(other));
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY }));
    expect(getTheme()).toMatchObject({ palette: 'bordeaux', mode: 'dunkel' });
    expect(document.documentElement.dataset.palette).toBe('bordeaux');
  });

  it('a choice made before the user was known is saved, not overwritten by the stored row', async () => {
    const s = fakeServer({ palette: 'bordeaux', mode: 'hell', updated_at: 'T0' });
    chooseTheme({ palette: 'gruen' }); // e.g. offline fallback session, getSession() without session
    expect(getTheme()).toMatchObject({ dirty: true, userId: null });
    await syncTheme(s.b);
    expect(s.row).toMatchObject({ palette: 'gruen' });
    expect(getTheme()).toMatchObject({ palette: 'gruen', dirty: false, userId: 'u1' });
  });

  it('setThemeUser (bound user, also offline) claims the pending choice; later choices get the user directly', () => {
    chooseTheme({ palette: 'gruen' });
    setThemeUser('u1');
    expect(getTheme()).toMatchObject({ palette: 'gruen', dirty: true, userId: 'u1' });
    chooseTheme({ mode: 'dunkel' });
    expect(getTheme().userId).toBe('u1');
  });

  it('never pushes the unsaved choice of another user', async () => {
    chooseTheme({ palette: 'gruen' }, 'someone-else');
    const s = fakeServer(null);
    await syncTheme(s.b);
    expect(s.b.saveTheme).not.toHaveBeenCalled();
  });

  it('quick successive choices are saved in order; the last choice wins on the server and locally', async () => {
    const s = fakeServer({ palette: 'blau', mode: 'system', updated_at: 'T0' });
    await syncTheme(s.b);
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const realSave = s.b.saveTheme.getMockImplementation()!;
    s.b.saveTheme.mockImplementationOnce(async (c, base) => { await gate; return realSave(c, base); });
    chooseTheme({ palette: 'gruen' }, 'u1');
    const first = syncTheme(s.b);
    await Promise.resolve();
    chooseTheme({ palette: 'bordeaux' }, 'u1');
    const second = syncTheme(s.b); // joins the running sync, which runs once more
    release();
    await Promise.all([first, second]);
    expect(s.b.saveTheme).toHaveBeenCalledTimes(2);
    expect(s.b.saveTheme.mock.calls[0]).toEqual([{ palette: 'gruen', mode: 'system' }, 'T0']);
    // the second save builds on the row the first one produced (server time), so it is not refused
    expect(s.b.saveTheme.mock.calls[1]).toEqual([{ palette: 'bordeaux', mode: 'system' }, '2027-01-01T10:00:00.000001+00:00']);
    expect(s.row).toMatchObject({ palette: 'bordeaux' });
    expect(getTheme()).toMatchObject({ palette: 'bordeaux', dirty: false, serverAt: s.row!.updated_at });
  });

  it('keeps the local choice and reports failure when offline', async () => {
    chooseTheme({ palette: 'gruen' }, 'u1');
    const s = fakeServer(null);
    s.b.saveTheme.mockRejectedValue(new Error('offline'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await syncTheme(s.b)).toBe(false);
    expect(getTheme()).toMatchObject({ palette: 'gruen', dirty: true });
  });

  it('does nothing while signed out', async () => {
    const s = fakeServer(null, null);
    expect(await syncTheme(s.b)).toBe(false);
    expect(s.b.fetchTheme).not.toHaveBeenCalled();
  });
});
