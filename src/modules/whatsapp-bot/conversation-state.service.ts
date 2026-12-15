import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../common/redis/redis.service';
import type { Env } from '../../config/env.schema';
import type { BotFlow, BotLocale, ConversationState, PendingWriteAction } from './whatsapp-bot.types';

@Injectable()
export class ConversationStateService {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private key(waSenderId: string) {
    return `wa:session:${waSenderId}`;
  }

  private ttl(): number {
    return this.config.get('WHATSAPP_SESSION_TTL_SEC', { infer: true });
  }

  empty(waSenderId: string, phoneE164?: string): ConversationState {
    const now = new Date().toISOString();
    return {
      waSenderId,
      phoneE164,
      locale: 'EN',
      flow: 'onboarding_locale',
      step: 'choose_locale',
      linked: false,
      optedOut: false,
      drafts: {},
      lastActiveAt: now,
      createdAt: now,
    };
  }

  async get(waSenderId: string): Promise<ConversationState | null> {
    const raw = await this.redis.client.get(this.key(waSenderId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as ConversationState;
    } catch {
      return null;
    }
  }

  /**
   * Load session or create a fresh one. If Redis key expired, marks recoveredFromExpiry.
   */
  async getOrCreate(waSenderId: string, phoneE164?: string): Promise<ConversationState> {
    const existing = await this.get(waSenderId);
    if (existing) {
      existing.recoveredFromExpiry = false;
      if (phoneE164 && !existing.phoneE164) existing.phoneE164 = phoneE164;
      return existing;
    }
    const fresh = this.empty(waSenderId, phoneE164);
    fresh.recoveredFromExpiry = true;
    return fresh;
  }

  async save(state: ConversationState): Promise<void> {
    state.lastActiveAt = new Date().toISOString();
    await this.redis.client.set(this.key(state.waSenderId), JSON.stringify(state), 'EX', this.ttl());
  }

  async clear(waSenderId: string): Promise<void> {
    await this.redis.client.del(this.key(waSenderId));
  }

  async patch(
    waSenderId: string,
    patch: Partial<
      Pick<
        ConversationState,
        | 'locale'
        | 'flow'
        | 'step'
        | 'userId'
        | 'linked'
        | 'optedOut'
        | 'drafts'
        | 'pendingWrite'
        | 'phoneE164'
      >
    >,
  ): Promise<ConversationState> {
    const state = (await this.get(waSenderId)) ?? this.empty(waSenderId);
    Object.assign(state, patch);
    await this.save(state);
    return state;
  }

  setFlow(state: ConversationState, flow: BotFlow, step: string) {
    state.flow = flow;
    state.step = step;
  }

  setDraft(state: ConversationState, key: string, value: unknown) {
    state.drafts = { ...state.drafts, [key]: value };
  }

  clearDrafts(state: ConversationState) {
    state.drafts = {};
  }

  setPending(state: ConversationState, pending: PendingWriteAction | undefined) {
    state.pendingWrite = pending;
  }

  setLocale(state: ConversationState, locale: BotLocale) {
    state.locale = locale;
  }
}
