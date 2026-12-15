import { describe, expect, it, vi } from 'vitest';
import { DomainActionsService } from './domain-actions.service';
import type { ConversationState } from '../whatsapp-bot.types';

describe('DomainActionsService pending writes', () => {
  const spend = {
    create: vi.fn(async (_uid: string, dto: { amount: number; channel: string }) => ({
      amount: dto.amount,
      channel: dto.channel,
    })),
    list: vi.fn(),
    getCompliance: vi.fn(),
  };
  const plans = {
    getCurrent: vi.fn(),
    updateBudget: vi.fn(),
  };
  const users = { getProfile: vi.fn(), updateProfile: vi.fn() };
  const reports = { generatePlanPdf: vi.fn() };
  const feedback = { create: vi.fn() };
  const handoff = { mint: vi.fn(), frontendBase: () => 'http://localhost:3000' };
  const ai = { answer: vi.fn() };
  const questionnaire = {
    getOrCreateSession: vi.fn(),
    saveStep: vi.fn(),
    submit: vi.fn(),
  };

  const svc = new DomainActionsService(
    questionnaire as any,
    plans as any,
    spend as any,
    users as any,
    reports as any,
    feedback as any,
    handoff as any,
    ai as any,
  );

  it('prepareSpendCreate requires later confirm (does not write yet)', () => {
    const state = { drafts: {}, pendingWrite: undefined } as ConversationState;
    const { pending, summary } = svc.prepareSpendCreate(state, {
      channel: 'Social Media Marketing',
      amount: 2500,
    });
    expect(spend.create).not.toHaveBeenCalled();
    expect(pending.kind).toBe('spend_create');
    expect(state.pendingWrite?.id).toBe(pending.id);
    expect(summary).toMatch(/2,?500/);
  });

  it('executePending spend_create calls SpendService once', async () => {
    const result = await svc.executePending('user-1', {
      id: 'abc',
      kind: 'spend_create',
      payload: { channel: 'Ads', amount: 100 },
    });
    expect(spend.create).toHaveBeenCalledWith('user-1', {
      channel: 'Ads',
      amount: 100,
    });
    expect(result.summary).toContain('Ads');
  });
});
