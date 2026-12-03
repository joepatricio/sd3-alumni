export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'sd3-alumni-theme';

export interface MediaQueryListLike {
  matches: boolean;
  addEventListener?: (type: 'change', listener: (event: { matches: boolean }) => void) => void;
  removeEventListener?: (type: 'change', listener: (event: { matches: boolean }) => void) => void;
  addListener?: (listener: (event: { matches: boolean }) => void) => void;
  removeListener?: (listener: (event: { matches: boolean }) => void) => void;
}

export type MatchMediaFn = (query: string) => MediaQueryListLike;

export function isValidTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark';
}

function getDefaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function getDefaultMatchMedia(): MatchMediaFn | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  return window.matchMedia.bind(window);
}

export function readStoredTheme(storage?: Storage | null): Theme | null {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return null;
  try {
    const raw = target.getItem(THEME_STORAGE_KEY);
    return isValidTheme(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function writeStoredTheme(theme: Theme, storage?: Storage | null): boolean {
  if (!isValidTheme(theme)) return false;
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return false;
  try {
    target.setItem(THEME_STORAGE_KEY, theme);
    return true;
  } catch {
    return false;
  }
}

export function clearStoredTheme(storage?: Storage | null): boolean {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return false;
  try {
    target.removeItem(THEME_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function getSystemTheme(matchMediaFn?: MatchMediaFn | null): Theme {
  const fn = matchMediaFn === undefined ? getDefaultMatchMedia() : matchMediaFn;
  if (!fn) return 'light';
  try {
    return fn('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function resolveInitialTheme(options?: {
  storage?: Storage | null;
  matchMedia?: MatchMediaFn | null;
}): Theme {
  const stored = readStoredTheme(options?.storage);
  if (stored) return stored;
  return getSystemTheme(options?.matchMedia);
}

export function getNextTheme(current: Theme): Theme {
  return current === 'dark' ? 'light' : 'dark';
}

export function applyThemeToDocument(theme: Theme, root?: HTMLElement | null): void {
  const target =
    root === undefined
      ? typeof document !== 'undefined'
        ? document.documentElement
        : null
      : root;
  if (!target) return;

  target.classList.toggle('dark', theme === 'dark');
  target.style.colorScheme = theme;
  target.dataset.theme = theme;
}
