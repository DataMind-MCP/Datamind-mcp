/**
 * Light/dark theme preference. "system" follows the OS setting.
 *
 * The preference is the only value the app keeps in web storage (it is not
 * sensitive). public/theme-init.js applies the same logic before first paint;
 * keep the storage key and attribute in sync with it.
 */
export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'dm-theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

function storage(): Storage | undefined {
  try {
    // eslint-disable-next-line no-restricted-properties -- theme preference only, never tokens (DECISIONS D4)
    return window.localStorage;
  } catch {
    return undefined; // storage disabled (privacy mode, sandboxed frame)
  }
}

export function readThemePreference(): ThemePreference {
  let value: string | null | undefined;
  try {
    value = storage()?.getItem(THEME_STORAGE_KEY);
  } catch {
    value = undefined;
  }
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function systemPrefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches;
}

export function resolveTheme(preference: ThemePreference, prefersDark: boolean): ResolvedTheme {
  if (preference === 'system') return prefersDark ? 'dark' : 'light';
  return preference;
}

/** Saves the preference and updates <html data-theme>. Returns the theme now shown. */
export function applyThemePreference(preference: ThemePreference): ResolvedTheme {
  try {
    if (preference === 'system') storage()?.removeItem(THEME_STORAGE_KEY);
    else storage()?.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Not saved; the choice still applies to this page.
  }
  const theme = resolveTheme(preference, systemPrefersDark());
  document.documentElement.dataset.theme = theme;
  return theme;
}

/** Calls `onChange` when the OS theme changes. Returns an unsubscribe function. */
export function watchSystemTheme(onChange: (prefersDark: boolean) => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const query = window.matchMedia(DARK_QUERY);
  const listener = (event: MediaQueryListEvent) => {
    onChange(event.matches);
  };
  query.addEventListener('change', listener);
  return () => {
    query.removeEventListener('change', listener);
  };
}
