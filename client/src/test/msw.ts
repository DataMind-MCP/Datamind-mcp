import { setupServer } from 'msw/node';

/**
 * Test-only API mocking. No handlers by default: each test installs the ones
 * it needs (usually `new FakeHost().handlers()`), and any request without a
 * handler fails the test, so nothing can reach a real network.
 */
export const server = setupServer();
