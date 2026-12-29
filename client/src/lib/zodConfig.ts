import { z } from 'zod';

// The production CSP forbids eval (no 'unsafe-eval', Trusted Types required).
// By default Zod 4 probes `new Function` and compiles parsers at runtime; the
// probe alone is reported as a CSP violation. Jitless mode skips both.
// Imported first by main.tsx (and the test setup) so it runs before any parse.
z.config({ jitless: true });
