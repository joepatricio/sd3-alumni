import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_STORAGE_KEY,
  isValidTheme,
  readStoredTheme,
  writeStoredTheme,
  clearStoredTheme,
  getSystemTheme,
  resolveInitialTheme,
  getNextTheme,
  applyThemeToDocument,
  type MatchMediaFn,
} from '../../src/lib/theme.ts';

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function createThrowingStorage(): Storage {
  return {
    get length() {
      return 0;
    },
    clear() {
      throw new Error('Storage unavailable');
    },
    getItem() {
      throw new Error('Storage unavailable');
    },
    key() {
      throw new Error('Storage unavailable');
    },
    removeItem() {
      throw new Error('Storage unavailable');
    },
    setItem() {
      throw new Error('Storage unavailable');
    },
  };
}

function createMockMatchMedia(matchesDark: boolean): MatchMediaFn {
  return (query: string) => ({
    matches: query === '(prefers-color-scheme: dark)' ? matchesDark : false,
  });
}

test('isValidTheme validates supported theme values only', () => {
  assert.equal(isValidTheme('light'), true);
  assert.equal(isValidTheme('dark'), true);
  assert.equal(isValidTheme('system'), false);
  assert.equal(isValidTheme(''), false);
  assert.equal(isValidTheme(null), false);
  assert.equal(isValidTheme(undefined), false);
  assert.equal(isValidTheme(42), false);
});

test('storage helpers read, write, clear, and tolerate throwing Storage', () => {
  const storage = createMemoryStorage();

  assert.equal(readStoredTheme(storage), null);
  assert.equal(writeStoredTheme('dark', storage), true);
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'dark');
  assert.equal(readStoredTheme(storage), 'dark');

  assert.equal(writeStoredTheme('light', storage), true);
  assert.equal(readStoredTheme(storage), 'light');

  storage.setItem(THEME_STORAGE_KEY, 'corrupt-value');
  assert.equal(readStoredTheme(storage), null);

  assert.equal(clearStoredTheme(storage), true);
  assert.equal(storage.getItem(THEME_STORAGE_KEY), null);

  const throwing = createThrowingStorage();
  assert.equal(readStoredTheme(throwing), null);
  assert.equal(writeStoredTheme('dark', throwing), false);
  assert.equal(clearStoredTheme(throwing), false);
  assert.equal(readStoredTheme(null), null);
  assert.equal(writeStoredTheme('dark', null), false);
  assert.equal(clearStoredTheme(null), false);
});

test('getSystemTheme & resolveInitialTheme', () => {
  assert.equal(getSystemTheme(createMockMatchMedia(true)), 'dark');
  assert.equal(getSystemTheme(createMockMatchMedia(false)), 'light');
  assert.equal(getSystemTheme(null), 'light');
  assert.equal(
    getSystemTheme(() => {
      throw new Error('matchMedia unsupported');
    }),
    'light'
  );

  // Stored preference overrides system preference
  const darkStorage = createMemoryStorage({ [THEME_STORAGE_KEY]: 'dark' });
  assert.equal(
    resolveInitialTheme({
      storage: darkStorage,
      matchMedia: createMockMatchMedia(false),
    }),
    'dark'
  );

  const lightStorage = createMemoryStorage({ [THEME_STORAGE_KEY]: 'light' });
  assert.equal(
    resolveInitialTheme({
      storage: lightStorage,
      matchMedia: createMockMatchMedia(true),
    }),
    'light'
  );

  // Falls back to system preference when storage is empty or invalid
  const emptyStorage = createMemoryStorage();
  assert.equal(
    resolveInitialTheme({
      storage: emptyStorage,
      matchMedia: createMockMatchMedia(true),
    }),
    'dark'
  );
  assert.equal(
    resolveInitialTheme({
      storage: createMemoryStorage({ [THEME_STORAGE_KEY]: 'invalid' }),
      matchMedia: createMockMatchMedia(true),
    }),
    'dark'
  );

  // Safe fallback when both storage and matchMedia fail
  assert.equal(
    resolveInitialTheme({
      storage: createThrowingStorage(),
      matchMedia: null,
    }),
    'light'
  );
});

test('getNextTheme toggles between light and dark', () => {
  assert.equal(getNextTheme('light'), 'dark');
  assert.equal(getNextTheme('dark'), 'light');
});

test('applyThemeToDocument updates classList, colorScheme, and data-theme', () => {
  const classes = new Set<string>();
  const fakeRoot = {
    classList: {
      toggle(token: string, force?: boolean) {
        if (force === undefined) {
          if (classes.has(token)) {
            classes.delete(token);
            return false;
          }
          classes.add(token);
          return true;
        }
        if (force) {
          classes.add(token);
        } else {
          classes.delete(token);
        }
        return force;
      },
    },
    style: { colorScheme: '' },
    dataset: {} as Record<string, string>,
  } as unknown as HTMLElement;

  applyThemeToDocument('dark', fakeRoot);
  assert.equal(classes.has('dark'), true);
  assert.equal(fakeRoot.style.colorScheme, 'dark');
  assert.equal(fakeRoot.dataset.theme, 'dark');

  applyThemeToDocument('light', fakeRoot);
  assert.equal(classes.has('dark'), false);
  assert.equal(fakeRoot.style.colorScheme, 'light');
  assert.equal(fakeRoot.dataset.theme, 'light');

  // Tolerates null root safely
  applyThemeToDocument('dark', null);
});
