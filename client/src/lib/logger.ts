/**
 * Development-only logging. In production builds `import.meta.env.DEV` is the
 * constant `false`, so the bundler removes these calls and nothing reaches the
 * browser console (DECISIONS D14). Never pass tokens or passwords here.
 */
export const logger = {
  error(message: string, detail?: unknown): void {
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console -- development only, removed from production builds
      console.error(`[datamind] ${message}`, detail);
    }
  },
  warn(message: string, detail?: unknown): void {
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console -- development only, removed from production builds
      console.warn(`[datamind] ${message}`, detail);
    }
  },
};
