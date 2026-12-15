import { describe, expect, it, vi, beforeEach } from 'vitest';
import { OrchestratorService } from './orchestrator.service';
import type { ConversationState } from './whatsapp-bot.types';

function baseState(over: Partial<ConversationState> = {}): ConversationState {
  const now = new Date().toISOString();
  return {
    waSenderId: '919999000111',
    phoneE164: '+919999000111',
    locale: 'EN',
    flow: 'menu',
    step: 'main',
    linked: true,
    optedOut: false,
    userId: 'user-1',
    drafts: {},
    lastActiveAt: now,
    createdAt: now,
    ...over,
  };
}

describe('OrchestratorService auth + confirm', () => {
  const sent: Array<{ body: string }> = [];
  let stateMem: ConversationState | null = null;

  const stateStore = {
    getOrCreate: vi.fn(async () => stateMem ?? baseState({ linked: false, flow: 'onboarding_locale', userId: undefined })),
    save: vi.fn(async (s: ConversationState) => {
      stateMem = { ...s };
    }),
    clearDrafts: (s: ConversationState) => {
      s.drafts = {};
    },
  };

  const linking = {
    findLink: vi.fn(async () => null),
    setOptOut: vi.fn(),
    assertEmail: (e: string) => e,
    sendEmailOtp: vi.fn(),
    verifyEmailOtp: vi.fn(),
    linkExistingAccount: vi.fn(),
    createAndLinkAccount: vi.fn(),
  };

  const renderer = {
    toAddress: () => '+919999000111',
    text: vi.fn(async (_to: string, body: string) => {
      sent.push({ body });
    }),
    link: vi.fn(async (_to: string, body: string) => {
      sent.push({ body });
    }),
    document: vi.fn(),
    msg: (_l: string, key: string, vars?: Record<string, string>) => {
      if (key === 'confirm_prompt') return `CONFIRM:${vars?.summary}`;
      if (key === 'cancelled') return 'CANCELLED';
      if (key === 'confirmed') return `DONE:${vars?.summary}`;
      if (key === 'need_link') return 'NEED_LINK';
      if (key === 'choose_locale') return 'CHOOSE_LOCALE';
      if (key === 'menu') return 'MENU';
      if (key === 'help') return 'HELP';
      return key;
    },
    supportsDocuments: () => false,
  };

  const actions = {
    executePending: vi.fn(async () => ({ summary: 'Spend logged: ₹100 on Ads' })),
    prepareSpendCreate: vi.fn(),
    frontendBase: () => 'http://localhost:3000',
    mintHandoff: vi.fn(),
    questionnaireStatus: vi.fn(),
    planSummary: vi.fn(),
    spendChannels: vi.fn(),
    progressSummary: vi.fn(),
    profileSnapshot: vi.fn(),
    askAi: vi.fn(),
    reportHandoff: vi.fn(),
    buildReport: vi.fn(),
    getCurrentPlan: vi.fn(),
    prepareBudgetUpdate: vi.fn(),
    prepareProfileUpdate: vi.fn(),
    prepareFeedback: vi.fn(),
    prepareQuestionnaireSubmit: vi.fn(),
  };

  let orch: OrchestratorService;

  beforeEach(() => {
    sent.length = 0;
    stateMem = null;
    vi.clearAllMocks();
    orch = new OrchestratorService(
      stateStore as any,
      linking as any,
      renderer as any,
      actions as any,
    );
  });

  it('does not expose private data to unlinked senders', async () => {
    stateMem = baseState({
      linked: false,
      flow: 'onboarding_locale',
      userId: undefined,
      step: 'choose_locale',
      recoveredFromExpiry: false,
    });
    linking.findLink.mockResolvedValue(null);

    await orch.handleInbound({
      provider: 'meta',
      eventId: 'e1',
      waSenderId: '919999000111',
      kind: 'text',
      text: 'show my plan',
    });

    expect(actions.planSummary).not.toHaveBeenCalled();
    expect(actions.executePending).not.toHaveBeenCalled();
    expect(sent.length).toBeGreaterThan(0);
  });

  it('cancel clears pending write without executing', async () => {
    stateMem = baseState({
      flow: 'confirm_write',
      pendingWrite: {
        id: 'p1',
        kind: 'spend_create',
        payload: { channel: 'Ads', amount: 100 },
      },
      drafts: { confirmSummary: 'Log spend' },
    });
    linking.findLink.mockResolvedValue({ userId: 'user-1', optedOutAt: null });

    await orch.handleInbound({
      provider: 'meta',
      eventId: 'e2',
      waSenderId: '919999000111',
      kind: 'text',
      text: 'cancel',
    });

    expect(actions.executePending).not.toHaveBeenCalled();
    expect(stateMem?.pendingWrite).toBeUndefined();
    expect(sent.some((s) => s.body === 'CANCELLED')).toBe(true);
  });

  it('confirm executes pending write once; second confirm is idempotent', async () => {
    stateMem = baseState({
      flow: 'confirm_write',
      pendingWrite: {
        id: 'p2',
        kind: 'spend_create',
        payload: { channel: 'Ads', amount: 100 },
      },
      drafts: { confirmSummary: 'Log spend ₹100 on Ads' },
    });
    linking.findLink.mockResolvedValue({ userId: 'user-1', optedOutAt: null });

    await orch.handleInbound({
      provider: 'meta',
      eventId: 'e3',
      waSenderId: '919999000111',
      kind: 'text',
      text: 'confirm',
    });

    expect(actions.executePending).toHaveBeenCalledTimes(1);

    // Simulate duplicate delivery with pending already cleared / applied marker
    stateMem = {
      ...stateMem!,
      flow: 'confirm_write',
      pendingWrite: {
        id: 'p2',
        kind: 'spend_create',
        payload: { channel: 'Ads', amount: 100 },
      },
      drafts: { ...stateMem!.drafts, 'applied:p2': true, confirmSummary: 'Log spend' },
    };

    await orch.handleInbound({
      provider: 'meta',
      eventId: 'e4',
      waSenderId: '919999000111',
      kind: 'text',
      text: '1',
    });

    expect(actions.executePending).toHaveBeenCalledTimes(1);
  });
});
