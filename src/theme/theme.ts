import { useSyncExternalStore } from 'react';

export type Palette = 'blau' | 'gruen' | 'anthrazit' | 'bordeaux';
export type Mode = 'hell' | 'dunkel' | 'system';
export interface ThemeChoice { palette: Palette; mode: Mode }

/** Local cache: applied before React starts (see index.html), so there is no flash and it works offline. */
export interface StoredTheme extends ThemeChoice {
  /** chosen on this device and not yet saved in the database */
  dirty: boolean;
  /** owner of the choice; a different user's unsaved choice is never pushed (null: not known yet) */
  userId: string | null;
  /** updated_at of the database row this device last saw (server clock; base for compare-and-set) */
  serverAt: string | null;
  /** whose row serverAt belongs to */
  serverUser: string | null;
  /** local change counter: detects a new choice while a save is in flight */
  rev: number;
}

export const THEME_KEY = 'p2l-theme';
export const PALETTES: { value: Palette; label: string; swatch: string }[] = [
  { value: 'blau', label: 'Dunkelblau', swatch: '#1e3a5f' },
  { value: 'gruen', label: 'Grün', swatch: '#1f5240' },
  { value: 'anthrazit', label: 'Anthrazit', swatch: '#33383f' },
  { value: 'bordeaux', label: 'Bordeaux', swatch: '#6e1f33' },
];
export const MODES: { value: Mode; label: string }[] = [
  { value: 'hell', label: 'Hell' },
  { value: 'dunkel', label: 'Dunkel' },
  { value: 'system', label: 'Automatisch' },
];
/** browser bar colour per palette and effective mode (matches --bar in tokens.css) */
const BAR: Record<Palette, [string, string]> = {
  blau: ['#1e3a5f', '#101b2b'],
  gruen: ['#1f5240', '#101c18'],
  anthrazit: ['#2b2f35', '#15181b'],
  bordeaux: ['#6e1f33', '#1c1115'],
};

export const DEFAULT_THEME: StoredTheme = { palette: 'blau', mode: 'system', dirty: false, userId: null, serverAt: null, serverUser: null, rev: 0 };

const isPalette = (v: unknown): v is Palette => PALETTES.some(p => p.value === v);
const isMode = (v: unknown): v is Mode => MODES.some(m => m.value === v);
export const isThemeChoice = <T extends { palette?: unknown; mode?: unknown }>(v: T | null | undefined): v is T & ThemeChoice =>
  !!v && isPalette(v.palette) && isMode(v.mode);

export function readLocalTheme(): StoredTheme {
  try {
    const raw = JSON.parse(localStorage.getItem(THEME_KEY) ?? 'null') as Partial<StoredTheme> | null;
    if (!raw || !isThemeChoice(raw)) return DEFAULT_THEME;
    const str = (v: unknown) => (typeof v === 'string' ? v : null);
    return {
      palette: raw.palette, mode: raw.mode,
      dirty: raw.dirty === true,
      userId: str(raw.userId),
      serverAt: str(raw.serverAt),
      serverUser: str(raw.serverUser),
      rev: typeof raw.rev === 'number' ? raw.rev : 0,
    };
  } catch {
    return DEFAULT_THEME;
  }
}

function prefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function effectiveMode(mode: Mode): 'light' | 'dark' {
  if (mode === 'system') return prefersDark() ? 'dark' : 'light';
  return mode === 'dunkel' ? 'dark' : 'light';
}

export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  const eff = effectiveMode(choice.mode);
  root.dataset.palette = choice.palette;
  root.dataset.theme = eff;
  root.style.colorScheme = eff;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[choice.palette][eff === 'dark' ? 1 : 0]);
}

let current: StoredTheme = DEFAULT_THEME;
let knownUser: string | null = null;
const listeners = new Set<() => void>();

function store(next: StoredTheme) {
  current = next;
  try { localStorage.setItem(THEME_KEY, JSON.stringify(next)); } catch { /* private mode: still applied */ }
  applyTheme(next);
  listeners.forEach(l => l());
}

/** Reads the cache and applies it; follows the system setting while mode is 'system'. Call once at start. */
export function initTheme(): void {
  current = readLocalTheme();
  knownUser = null;
  applyTheme(current);
  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if (current.mode === 'system') applyTheme(current); };
    mq.addEventListener?.('change', onChange);
  }
  if (!storageListening) {
    storageListening = true;
    // another tab chose or synced: follow it, so this tab neither shows nor pushes an outdated choice
    window.addEventListener('storage', e => {
      if (e.key !== THEME_KEY) return;
      current = readLocalTheme();
      applyTheme(current);
      listeners.forEach(l => l());
    });
  }
}
let storageListening = false;

export function getTheme(): StoredTheme { return current; }

/**
 * The signed-in user is known (also in the offline fallback session). An unsaved choice made before the
 * user was known belongs to them, so it is saved at the next sync instead of being overwritten.
 */
export function setThemeUser(userId: string | null): void {
  knownUser = userId;
  if (userId && current.dirty && current.userId === null) store({ ...current, userId });
}

/** The learner's own choice on this device: applied at once, saved later by syncTheme. */
export function chooseTheme(choice: Partial<ThemeChoice>, userId: string | null = null): void {
  store({ ...current, ...choice, dirty: true, userId: userId ?? knownUser, rev: current.rev + 1 });
}

/** The row stored in the database is applied (only when this device has no unsaved tap). */
export function acceptServerTheme(row: ThemeChoice & { updated_at: string }, userId: string): void {
  store({ ...current, palette: row.palette, mode: row.mode, dirty: false, userId, serverAt: row.updated_at, serverUser: userId });
}

/** Our save was applied as `updatedAt`; still dirty if the learner chose again in the meantime. */
export function markThemeSaved(rev: number, updatedAt: string, userId: string): void {
  store({ ...current, dirty: current.rev !== rev, serverAt: updatedAt, serverUser: userId });
}

/** Remember the server row's time (base for the next save) without touching the local choice. */
export function noteServerAt(updatedAt: string, userId: string): void {
  store({ ...current, serverAt: updatedAt, serverUser: userId });
}

export function useTheme(): StoredTheme {
  return useSyncExternalStore(
    cb => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => current,
  );
}
