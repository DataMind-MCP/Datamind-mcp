import { useEffect, useId, useState } from 'react';
import {
  applyThemePreference,
  readThemePreference,
  watchSystemTheme,
  type ThemePreference,
} from '../lib/theme';

const OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function isThemePreference(value: string): value is ThemePreference {
  return OPTIONS.some((option) => option.value === value);
}

/** Native select: keyboard and screen-reader support come for free. */
export function ThemeSelect() {
  const id = useId();
  const [preference, setPreference] = useState<ThemePreference>(readThemePreference);

  // While "system" is selected, follow OS theme changes live.
  useEffect(() => {
    if (preference !== 'system') return undefined;
    return watchSystemTheme(() => applyThemePreference('system'));
  }, [preference]);

  return (
    <div className="flex items-center gap-2 text-sm">
      <label htmlFor={id} className="text-fg-muted">
        Theme
      </label>
      <select
        id={id}
        value={preference}
        className="rounded-md border border-line-strong bg-surface px-2 py-1 text-fg"
        onChange={(event) => {
          const next = event.target.value;
          if (!isThemePreference(next)) return;
          applyThemePreference(next);
          setPreference(next);
        }}
      >
        {OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
