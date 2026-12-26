import '../lib/zodConfig';
import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { server } from './msw';

// findBy*/waitFor: lazy screen chunks (with Recharts) can take seconds to load
// on their first use in a test file.
configure({ asyncUtilTimeout: 8000 });

// jsdom has no layout: scrolling is a no-op there.
// (config tests run in the node environment, which has no Element.)
if (typeof Element !== 'undefined') {
  Element.prototype.scrollIntoView = function scrollIntoView() {
    return undefined;
  };
}

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' });
});
// Vitest globals are off, so Testing Library cannot register its own cleanup.
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});
