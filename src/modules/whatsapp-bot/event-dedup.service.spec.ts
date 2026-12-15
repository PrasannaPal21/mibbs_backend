import { describe, expect, it, vi, beforeEach } from 'vitest';
import { EventDedupService } from './event-dedup.service';

describe('EventDedupService', () => {
  const store = new Map<string, string>();
  const redis = {
    client: {
      set: vi.fn(async (key: string, _v: string, _ex: string, _ttl: number, nx?: string) => {
        if (nx === 'NX' && store.has(key)) return null;
        store.set(key, '1');
        return 'OK';
      }),
      get: vi.fn(async (key: string) => store.get(key) ?? null),
    },
  };
  const config = {
    get: vi.fn(() => 172_800),
  };

  beforeEach(() => {
    store.clear();
    vi.clearAllMocks();
  });

  it('claims an event once and treats the second as duplicate', async () => {
    const svc = new EventDedupService(redis as any, config as any);
    expect(await svc.claim('evt-1')).toBe(true);
    expect(await svc.claim('evt-1')).toBe(false);
    expect(await svc.wasProcessed('evt-1')).toBe(true);
  });

  it('rejects empty event ids', async () => {
    const svc = new EventDedupService(redis as any, config as any);
    expect(await svc.claim('')).toBe(false);
  });
});
