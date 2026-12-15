import type { Locale } from '@prisma/client';

export type BotLocale = 'EN' | 'HI' | 'TE';

export type BotFlow =
  | 'idle'
  | 'onboarding_locale'
  | 'onboarding_path'
  | 'link_existing_email'
  | 'link_existing_otp'
  | 'link_new_name'
  | 'link_new_email'
  | 'link_new_otp'
  | 'menu'
  | 'questionnaire'
  | 'plan'
  | 'budget'
  | 'spend'
  | 'progress'
  | 'report'
  | 'profile'
  | 'feedback'
  | 'ai'
  | 'confirm_write'
  | 'opted_out';

export type PendingWriteAction =
  | {
      id: string;
      kind: 'spend_create';
      payload: {
        channel: string;
        amount: number;
        occurredOn?: string;
        note?: string;
      };
    }
  | {
      id: string;
      kind: 'budget_update';
      payload: { planId: string; monthlyBudget: number };
    }
  | {
      id: string;
      kind: 'profile_update';
      payload: {
        name?: string;
        businessName?: string;
        industry?: string;
        location?: string;
        yearsInBusiness?: string;
        marketingGoal?: string;
      };
    }
  | {
      id: string;
      kind: 'feedback_create';
      payload: { rating: number; comments?: string };
    }
  | {
      id: string;
      kind: 'questionnaire_submit';
      payload: Record<string, never>;
    };

export interface ConversationState {
  waSenderId: string;
  phoneE164?: string;
  locale: BotLocale;
  flow: BotFlow;
  step: string;
  userId?: string;
  linked: boolean;
  optedOut: boolean;
  drafts: Record<string, unknown>;
  pendingWrite?: PendingWriteAction;
  /** Set when session was reconstituted after TTL expiry */
  recoveredFromExpiry?: boolean;
  lastActiveAt: string;
  createdAt: string;
}

export function localeToPrisma(locale: BotLocale): Locale {
  return locale as Locale;
}

export function prismaToBotLocale(locale: Locale | string | null | undefined): BotLocale {
  if (locale === 'HI' || locale === 'TE' || locale === 'EN') return locale;
  return 'EN';
}

export const GLOBAL_COMMANDS = [
  'menu',
  'back',
  'cancel',
  'help',
  'stop',
  'optout',
  'unsubscribe',
] as const;
