import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ConversationStateService } from './conversation-state.service';

describe('ConversationStateService', () => {
  const mem = new Map<string, string>();
  const redis = {
    client: {
      get: vi.fn(async (k: string) => mem.get(k) ?? null),
      set: vi.fn(async (k: string, v: string) => {
        mem.set(k, v);
        return 'OK';
      }),
      del: vi.fn(async (k: string) => {
        mem.delete(k);
        return 1;
      }),
    },
  };
  const config = { get: vi.fn(() => 86_400) };

  beforeEach(() => {
    mem.clear();
    vi.clearAllMocks();
  });

  it('marks recoveredFromExpiry when no session exists', async () => {
    const svc = new ConversationStateService(redis as any, config as any);
    const state = await svc.getOrCreate('9198');
    expect(state.recoveredFromExpiry).toBe(true);
    expect(state.flow).toBe('onboarding_locale');
  });

  it('persists and reloads session without expiry flag', async () => {
    const svc = new ConversationStateService(redis as any, config as any);
    const state = svc.empty('9198');
    state.flow = 'menu';
    state.linked = true;
    state.userId = 'user-1';
    await svc.save(state);

    const loaded = await svc.getOrCreate('9198');
    expect(loaded.recoveredFromExpiry).toBe(false);
    expect(loaded.linked).toBe(true);
    expect(loaded.userId).toBe('user-1');
  });
});
