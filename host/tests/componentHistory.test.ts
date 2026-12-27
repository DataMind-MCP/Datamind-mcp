import { describe, expect, it } from '@jest/globals';
import { ComponentHistory } from '../src/application/services/dashboard.service.js';

describe('ComponentHistory (REST 1.2.0 server-side check times, P9-01)', () => {
  it('records the check time, keeps the last successful one after a failure and reports unknown without a check', () => {
    let now = new Date('2026-12-27T10:00:00.000Z');
    const history = new ComponentHistory(() => now);
    expect(history.record('postgres', undefined)).toEqual({ status: 'unknown', latencyMs: null, checkedAt: null, lastUpAt: null });
    expect(history.record('postgres', { status: 'up', latencyMs: 3.6 })).toEqual({
      status: 'up',
      latencyMs: 4,
      checkedAt: '2026-12-27T10:00:00.000Z',
      lastUpAt: '2026-12-27T10:00:00.000Z',
    });
    now = new Date('2026-12-27T10:05:00.000Z');
    expect(history.record('postgres', { status: 'down', latencyMs: 5000 })).toEqual({
      status: 'down',
      latencyMs: 5000,
      checkedAt: '2026-12-27T10:05:00.000Z',
      lastUpAt: '2026-12-27T10:00:00.000Z',
    });
    expect(history.record('redis', { status: 'down', latencyMs: 1 }).lastUpAt).toBeNull();
    expect(history.record('postgres', undefined).lastUpAt).toBe('2026-12-27T10:00:00.000Z');
  });
});
