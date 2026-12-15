import { Injectable, Logger } from '@nestjs/common';
import { OtpPurpose } from '@prisma/client';
import type { InboundMessage } from '../../providers/whatsapp/whatsapp.types';
import { ConversationStateService } from './conversation-state.service';
import { LinkingService } from './linking.service';
import { MessageRendererService } from './message-renderer.service';
import { DomainActionsService } from './actions/domain-actions.service';
import type { BotLocale, ConversationState } from './whatsapp-bot.types';

@Injectable()
export class OrchestratorService {
  private readonly logger = new Logger(OrchestratorService.name);

  constructor(
    private readonly stateStore: ConversationStateService,
    private readonly linking: LinkingService,
    private readonly renderer: MessageRendererService,
    private readonly actions: DomainActionsService,
  ) {}

  async handleInbound(message: InboundMessage): Promise<void> {
    const to = this.renderer.toAddress(message.phoneE164, message.waSenderId);
    try {
      const link = await this.linking.findLink(message.waSenderId);
      if (link?.optedOutAt) {
        const text = (message.text ?? '').trim().toLowerCase();
        if (text === 'start' || text === 'menu') {
          await this.linking.setOptOut(message.waSenderId, false);
        } else {
          await this.renderer.text(
            to,
            this.renderer.msg('EN', 'opted_out'),
            'opted_out',
          );
          return;
        }
      }

      let state = await this.stateStore.getOrCreate(message.waSenderId, message.phoneE164);
      if (state.recoveredFromExpiry && state.flow !== 'onboarding_locale') {
        // Soft recovery prompt once
        await this.renderer.text(to, this.renderer.msg(state.locale, 'resumed'), 'session_resume');
        state.recoveredFromExpiry = false;
        if (link && !link.optedOutAt) {
          state.userId = link.userId;
          state.linked = true;
          state.flow = 'menu';
          state.step = 'main';
        } else {
          state.flow = 'onboarding_locale';
          state.step = 'choose_locale';
        }
        await this.stateStore.save(state);
      } else if (link && !state.linked) {
        state.userId = link.userId;
        state.linked = true;
        if (state.flow === 'onboarding_locale' || state.flow === 'idle') {
          state.locale = (link.locale as BotLocale) || state.locale;
          state.flow = 'menu';
          state.step = 'main';
        }
      }

      const raw = (message.buttonId || message.listRowId || message.text || '').trim();
      const normalized = raw.toLowerCase();

      if (await this.handleGlobal(state, to, normalized, raw)) {
        await this.stateStore.save(state);
        return;
      }

      if (state.flow === 'confirm_write') {
        await this.handleConfirm(state, to, normalized);
        await this.stateStore.save(state);
        return;
      }

      if (!state.linked) {
        await this.handleOnboarding(state, to, raw, normalized);
        await this.stateStore.save(state);
        return;
      }

      await this.handleLinkedFlow(state, to, raw, normalized);
      await this.stateStore.save(state);
    } catch (err) {
      this.logger.error(
        `Orchestrator error sender=***${message.waSenderId.slice(-4)}: ${(err as Error).message}`,
      );
      try {
        await this.renderer.text(
          to,
          'Something went wrong on our side. Please try again or reply *menu*.',
          'error',
        );
      } catch {
        /* ignore */
      }
    }
  }

  private async handleGlobal(
    state: ConversationState,
    to: string,
    normalized: string,
    raw: string,
  ): Promise<boolean> {
    if (normalized === 'help') {
      await this.renderer.text(to, this.renderer.msg(state.locale, 'help'));
      return true;
    }
    if (normalized === 'stop' || normalized === 'optout' || normalized === 'unsubscribe') {
      if (state.drafts.stopArmed) {
        state.optedOut = true;
        await this.linking.setOptOut(state.waSenderId, true, state.locale);
        state.flow = 'opted_out';
        await this.renderer.text(to, this.renderer.msg(state.locale, 'opted_out'));
        return true;
      }
      state.drafts = { ...state.drafts, stopArmed: true };
      await this.renderer.text(to, this.renderer.msg(state.locale, 'stop_ack'));
      return true;
    }
    if (normalized === 'cancel') {
      state.pendingWrite = undefined;
      this.stateStore.clearDrafts(state);
      if (state.linked) {
        state.flow = 'menu';
        state.step = 'main';
      }
      await this.renderer.text(to, this.renderer.msg(state.locale, 'cancelled'));
      return true;
    }
    if (normalized === 'menu' || (normalized === '0' && state.linked)) {
      if (!state.linked) {
        await this.renderer.text(to, this.renderer.msg(state.locale, 'need_link'));
        return true;
      }
      state.pendingWrite = undefined;
      state.flow = 'menu';
      state.step = 'main';
      delete state.drafts.stopArmed;
      await this.renderer.text(to, this.renderer.msg(state.locale, 'menu'));
      return true;
    }
    if (normalized === 'back') {
      if (state.pendingWrite) {
        state.pendingWrite = undefined;
        state.flow = 'menu';
        state.step = 'main';
        await this.renderer.text(to, this.renderer.msg(state.locale, 'cancelled'));
        return true;
      }
      if (state.linked) {
        state.flow = 'menu';
        state.step = 'main';
        await this.renderer.text(to, this.renderer.msg(state.locale, 'menu'));
        return true;
      }
      return false;
    }
    // clear one-shot stop arm on other input
    if (state.drafts.stopArmed && normalized !== 'stop') {
      delete state.drafts.stopArmed;
    }
    return false;
  }

  private async handleConfirm(state: ConversationState, to: string, normalized: string) {
    const confirm =
      normalized === '1' ||
      normalized === 'confirm' ||
      normalized === 'yes' ||
      normalized === 'y';
    const cancel =
      normalized === '2' ||
      normalized === 'cancel' ||
      normalized === 'no' ||
      normalized === 'n';

    if (cancel) {
      state.pendingWrite = undefined;
      state.flow = 'menu';
      state.step = 'main';
      await this.renderer.text(to, this.renderer.msg(state.locale, 'cancelled'));
      return;
    }
    if (!confirm || !state.pendingWrite || !state.userId) {
      await this.renderer.text(
        to,
        this.renderer.msg(state.locale, 'confirm_prompt', {
          summary: state.drafts.confirmSummary
            ? String(state.drafts.confirmSummary)
            : 'Pending change',
        }),
      );
      return;
    }

    // Capture pending then clear before execute to avoid duplicate writes on retry
    const pending = state.pendingWrite;
    const appliedKey = `applied:${pending.id}`;
    if (state.drafts[appliedKey]) {
      state.pendingWrite = undefined;
      state.flow = 'menu';
      await this.renderer.text(to, 'Already applied. Reply *menu*.');
      return;
    }

    state.pendingWrite = undefined;
    state.drafts = { ...state.drafts, [appliedKey]: true };
    try {
      const result = await this.actions.executePending(state.userId, pending);
      state.flow = 'menu';
      state.step = 'main';
      await this.renderer.text(
        to,
        this.renderer.msg(state.locale, 'confirmed', { summary: result.summary }),
      );
    } catch (err) {
      this.logger.warn(`Write failed: ${(err as Error).message}`);
      await this.renderer.text(
        to,
        `Could not complete that change: ${(err as Error).message}. Reply *menu*.`,
      );
      state.flow = 'menu';
    }
  }

  private enterConfirm(state: ConversationState, summary: string) {
    state.flow = 'confirm_write';
    state.step = 'await_confirm';
    state.drafts = { ...state.drafts, confirmSummary: summary };
  }

  private async handleOnboarding(
    state: ConversationState,
    to: string,
    raw: string,
    normalized: string,
  ) {
    if (state.flow === 'onboarding_locale' || state.step === 'choose_locale') {
      let locale: BotLocale | null = null;
      if (normalized === '1' || normalized.startsWith('en')) locale = 'EN';
      if (normalized === '2' || normalized.includes('हि') || normalized === 'hi') locale = 'HI';
      if (normalized === '3' || normalized.includes('తె') || normalized === 'te') locale = 'TE';
      if (!locale) {
        await this.renderer.text(to, this.renderer.msg(state.locale, 'choose_locale'));
        return;
      }
      state.locale = locale;
      state.flow = 'onboarding_path';
      state.step = 'choose_path';
      await this.renderer.text(to, this.renderer.msg(locale, 'choose_path'));
      return;
    }

    if (state.flow === 'onboarding_path') {
      if (normalized === '1' || normalized.includes('existing')) {
        state.flow = 'link_existing_email';
        state.step = 'email';
        await this.renderer.text(to, this.renderer.msg(state.locale, 'ask_email'));
        return;
      }
      if (normalized === '2' || normalized.includes('new')) {
        state.flow = 'link_new_name';
        state.step = 'name';
        await this.renderer.text(to, this.renderer.msg(state.locale, 'ask_name'));
        return;
      }
      if (normalized === '3' || normalized.includes('web')) {
        const url = `${this.actions.frontendBase()}/login`;
        await this.renderer.link(to, this.renderer.msg(state.locale, 'handoff', { url }), url);
        return;
      }
      await this.renderer.text(to, this.renderer.msg(state.locale, 'choose_path'));
      return;
    }

    if (state.flow === 'link_existing_email') {
      try {
        const email = this.linking.assertEmail(raw);
        state.drafts = { ...state.drafts, email };
        await this.linking.sendEmailOtp(email, OtpPurpose.LOGIN);
        state.flow = 'link_existing_otp';
        state.step = 'otp';
        await this.renderer.text(to, this.renderer.msg(state.locale, 'ask_otp'));
      } catch (err) {
        await this.renderer.text(to, (err as Error).message);
      }
      return;
    }

    if (state.flow === 'link_existing_otp') {
      try {
        const email = String(state.drafts.email ?? '');
        await this.linking.verifyEmailOtp(email, raw.trim(), OtpPurpose.LOGIN);
        const phoneE164 = state.phoneE164 ?? `+${state.waSenderId}`;
        const { userId } = await this.linking.linkExistingAccount({
          waSenderId: state.waSenderId,
          phoneE164,
          email,
          locale: state.locale,
        });
        state.userId = userId;
        state.linked = true;
        state.flow = 'menu';
        state.step = 'main';
        await this.renderer.text(to, this.renderer.msg(state.locale, 'linked_ok'));
        await this.renderer.text(to, this.renderer.msg(state.locale, 'menu'));
      } catch (err) {
        await this.renderer.text(to, (err as Error).message);
      }
      return;
    }

    if (state.flow === 'link_new_name') {
      if (raw.trim().length < 2) {
        await this.renderer.text(to, this.renderer.msg(state.locale, 'ask_name'));
        return;
      }
      state.drafts = { ...state.drafts, name: raw.trim() };
      state.flow = 'link_new_email';
      state.step = 'email';
      await this.renderer.text(to, this.renderer.msg(state.locale, 'ask_new_email'));
      return;
    }

    if (state.flow === 'link_new_email') {
      try {
        const email = this.linking.assertEmail(raw);
        state.drafts = { ...state.drafts, email };
        await this.linking.sendEmailOtp(email, OtpPurpose.SIGNUP);
        state.flow = 'link_new_otp';
        state.step = 'otp';
        await this.renderer.text(to, this.renderer.msg(state.locale, 'ask_otp'));
      } catch (err) {
        await this.renderer.text(to, (err as Error).message);
      }
      return;
    }

    if (state.flow === 'link_new_otp') {
      try {
        const email = String(state.drafts.email ?? '');
        const name = String(state.drafts.name ?? 'MIBBS User');
        await this.linking.verifyEmailOtp(email, raw.trim(), OtpPurpose.SIGNUP);
        const phoneE164 = state.phoneE164 ?? `+${state.waSenderId}`;
        const { userId } = await this.linking.createAndLinkAccount({
          waSenderId: state.waSenderId,
          phoneE164,
          name,
          email,
          locale: state.locale,
        });
        state.userId = userId;
        state.linked = true;
        const handoff = await this.actions.mintHandoff(userId, 'signup_password', '/settings');
        state.flow = 'menu';
        state.step = 'main';
        await this.renderer.text(to, this.renderer.msg(state.locale, 'linked_ok'));
        await this.renderer.link(
          to,
          this.renderer.msg(state.locale, 'handoff', { url: handoff.url }),
          handoff.url,
        );
        await this.renderer.text(to, this.renderer.msg(state.locale, 'menu'));
      } catch (err) {
        await this.renderer.text(to, (err as Error).message);
      }
      return;
    }

    // Default: start locale
    state.flow = 'onboarding_locale';
    state.step = 'choose_locale';
    await this.renderer.text(to, this.renderer.msg(state.locale, 'choose_locale'));
  }

  private async handleLinkedFlow(
    state: ConversationState,
    to: string,
    raw: string,
    normalized: string,
  ) {
    const userId = state.userId!;

    if (state.flow === 'menu' || state.flow === 'idle') {
      await this.routeMenu(state, to, userId, normalized, raw);
      return;
    }

    if (state.flow === 'questionnaire') {
      await this.handleQuestionnaire(state, to, userId, normalized, raw);
      return;
    }

    if (state.flow === 'plan') {
      if (normalized.startsWith('why')) {
        await this.renderer.text(to, await this.actions.planWhy(userId, raw));
        return;
      }
      if (normalized === 'web') {
        const h = await this.actions.mintHandoff(userId, 'plan_detail', '/dashboard');
        await this.renderer.link(to, this.renderer.msg(state.locale, 'handoff', { url: h.url }), h.url);
        return;
      }
      await this.renderer.text(to, await this.actions.planSummary(userId));
      return;
    }

    if (state.flow === 'budget') {
      const amount = Number(raw.replace(/[₹,\s]/g, ''));
      if (!Number.isFinite(amount) || amount <= 0) {
        await this.renderer.text(to, 'Reply with the new monthly budget amount (e.g. 25000).');
        return;
      }
      const plan = await this.actions.getCurrentPlan(userId);
      const { summary } = this.actions.prepareBudgetUpdate(state, plan.id, amount);
      this.enterConfirm(state, summary);
      await this.renderer.text(
        to,
        this.renderer.msg(state.locale, 'confirm_prompt', { summary }),
      );
      return;
    }

    if (state.flow === 'spend') {
      await this.handleSpend(state, to, userId, normalized, raw);
      return;
    }

    if (state.flow === 'profile') {
      if (normalized === 'web') {
        const h = await this.actions.mintHandoff(userId, 'profile_edit', '/business-profile');
        await this.renderer.link(to, this.renderer.msg(state.locale, 'handoff', { url: h.url }), h.url);
        return;
      }
      const updates: Record<string, string> = {};
      for (const part of raw.split(/[\n,]/)) {
        const [k, ...rest] = part.split('=');
        if (!k || rest.length === 0) continue;
        const key = k.trim();
        const val = rest.join('=').trim();
        if (
          ['name', 'businessName', 'industry', 'location', 'yearsInBusiness', 'marketingGoal'].includes(
            key,
          )
        ) {
          updates[key] = val;
        }
      }
      if (Object.keys(updates).length === 0) {
        await this.renderer.text(to, await this.actions.profileSnapshot(userId));
        return;
      }
      const { summary } = this.actions.prepareProfileUpdate(state, updates);
      this.enterConfirm(state, summary);
      await this.renderer.text(
        to,
        this.renderer.msg(state.locale, 'confirm_prompt', { summary }),
      );
      return;
    }

    if (state.flow === 'feedback') {
      const m = raw.match(/^(\d)\s*(.*)$/);
      const rating = m ? Number(m[1]) : Number(raw);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        await this.renderer.text(to, 'Reply with a rating 1–5, optionally followed by a comment.');
        return;
      }
      const comments = m?.[2]?.trim() || undefined;
      const { summary } = this.actions.prepareFeedback(state, rating, comments);
      this.enterConfirm(state, summary);
      await this.renderer.text(
        to,
        this.renderer.msg(state.locale, 'confirm_prompt', { summary }),
      );
      return;
    }

    if (state.flow === 'ai') {
      const answer = await this.actions.askAi(userId, raw);
      await this.renderer.text(to, answer.slice(0, 1500));
      return;
    }

    // fallback to menu
    state.flow = 'menu';
    await this.renderer.text(to, this.renderer.msg(state.locale, 'menu'));
  }

  private async routeMenu(
    state: ConversationState,
    to: string,
    userId: string,
    normalized: string,
    raw: string,
  ) {
    const choice = normalized;
    if (choice === '1' || choice.includes('questionnaire')) {
      state.flow = 'questionnaire';
      state.step = 'active';
      await this.renderer.text(to, await this.actions.questionnaireStatus(userId));
      return;
    }
    if (choice === '2' || choice.includes('plan')) {
      state.flow = 'plan';
      state.step = 'summary';
      try {
        await this.renderer.text(to, await this.actions.planSummary(userId));
      } catch (err) {
        await this.renderer.text(to, (err as Error).message);
        state.flow = 'menu';
      }
      return;
    }
    if (choice === '3' || choice.includes('budget')) {
      state.flow = 'budget';
      state.step = 'amount';
      await this.renderer.text(to, 'Reply with your new monthly budget amount (numbers only). Confirm will be required.');
      return;
    }
    if (choice === '4' || choice.includes('spend')) {
      state.flow = 'spend';
      state.step = 'channel';
      try {
        const channels = await this.actions.spendChannels(userId);
        state.drafts = { ...state.drafts, channels };
        await this.renderer.text(
          to,
          `Log spend — reply with channel name:\n${channels.map((c, i) => `${i + 1}. ${c}`).join('\n')}`,
        );
      } catch (err) {
        await this.renderer.text(to, (err as Error).message);
        state.flow = 'menu';
      }
      return;
    }
    if (choice === '5' || choice.includes('progress')) {
      try {
        await this.renderer.text(to, await this.actions.progressSummary(userId));
      } catch (err) {
        await this.renderer.text(to, (err as Error).message);
      }
      return;
    }
    if (choice === '6' || choice.includes('report') || choice.includes('pdf')) {
      try {
        if (this.renderer.supportsDocuments()) {
          const report = await this.actions.buildReport(userId);
          if ('buffer' in report) {
            // Without a public media URL, Meta adapter falls back to text — also send handoff.
            const h = await this.actions.reportHandoff(userId);
            await this.renderer.document(to, {
              filename: report.filename,
              buffer: report.buffer,
              caption: 'Your MIBBS plan PDF',
              fallbackText: this.renderer.msg(state.locale, 'handoff', { url: h.url }),
            });
            await this.renderer.link(
              to,
              this.renderer.msg(state.locale, 'handoff', { url: h.url }),
              h.url,
            );
          }
        } else {
          const h = await this.actions.reportHandoff(userId);
          await this.renderer.link(
            to,
            this.renderer.msg(state.locale, 'handoff', { url: h.url }),
            h.url,
          );
        }
      } catch (err) {
        await this.renderer.text(to, (err as Error).message);
      }
      return;
    }
    if (choice === '7' || choice.includes('profile')) {
      state.flow = 'profile';
      state.step = 'edit';
      await this.renderer.text(to, await this.actions.profileSnapshot(userId));
      return;
    }
    if (choice === '8' || choice.includes('ai') || choice.includes('ask')) {
      state.flow = 'ai';
      state.step = 'ask';
      await this.renderer.text(to, this.renderer.msg(state.locale, 'ai_hint'));
      return;
    }
    if (choice === '9' || choice.includes('feedback')) {
      state.flow = 'feedback';
      state.step = 'rating';
      await this.renderer.text(to, 'Rate MIBBS 1–5 (optionally add a comment). Confirmation required.');
      return;
    }
    if (choice === '0' || choice.includes('web')) {
      const h = await this.actions.mintHandoff(userId, 'general', '/dashboard');
      await this.renderer.link(to, this.renderer.msg(state.locale, 'handoff', { url: h.url }), h.url);
      return;
    }

    await this.renderer.text(to, this.renderer.msg(state.locale, 'menu'));
  }

  private async handleQuestionnaire(
    state: ConversationState,
    to: string,
    userId: string,
    normalized: string,
    raw: string,
  ) {
    if (normalized === 'web') {
      const h = await this.actions.mintHandoff(userId, 'general', '/questionnaire/1');
      await this.renderer.link(to, this.renderer.msg(state.locale, 'handoff', { url: h.url }), h.url);
      return;
    }
    if (normalized === 'review') {
      await this.renderer.text(to, await this.actions.questionnaireReview(userId));
      return;
    }
    if (normalized === 'submit') {
      this.actions.prepareQuestionnaireSubmit(state);
      const summary = 'Submit questionnaire and generate marketing plan';
      this.enterConfirm(state, summary);
      await this.renderer.text(
        to,
        this.renderer.msg(state.locale, 'confirm_prompt', { summary }),
      );
      return;
    }

    // Parse key=value pairs into step data
    const data: Record<string, unknown> = {};
    for (const part of raw.split(/[\n,]/)) {
      const [k, ...rest] = part.split('=');
      if (!k || rest.length === 0) continue;
      const key = k.trim();
      let val: unknown = rest.join('=').trim();
      if (val === 'true' || val === 'false') val = val === 'true';
      if (typeof val === 'string' && /^\d+(\.\d+)?$/.test(val)) val = Number(val);
      if (typeof val === 'string' && val.includes('|')) {
        val = val.split('|').map((x) => {
          const n = Number(x);
          return Number.isFinite(n) ? n : x;
        });
      }
      data[key] = val;
    }

    if (Object.keys(data).length === 0) {
      await this.renderer.text(to, await this.actions.questionnaireStatus(userId));
      return;
    }

    try {
      const session = await this.actions.getQuestionnaireSession(userId);
      await this.actions.questionnaireSave(userId, session.currentStep, data);
      await this.renderer.text(
        to,
        `Saved step ${session.currentStep}. Reply with more fields, *review*, *submit*, or *web*.`,
      );
    } catch (err) {
      await this.renderer.text(to, (err as Error).message);
    }
  }

  private async handleSpend(
    state: ConversationState,
    to: string,
    userId: string,
    normalized: string,
    raw: string,
  ) {
    const channels = (state.drafts.channels as string[] | undefined) ?? [];

    if (state.step === 'channel') {
      let channel = raw.trim();
      const idx = Number(normalized);
      if (Number.isInteger(idx) && idx >= 1 && idx <= channels.length) {
        channel = channels[idx - 1];
      } else {
        const found = channels.find((c) => c.toLowerCase() === channel.toLowerCase());
        if (found) channel = found;
      }
      if (!channels.includes(channel)) {
        await this.renderer.text(
          to,
          `Unknown channel. Choose:\n${channels.map((c, i) => `${i + 1}. ${c}`).join('\n')}`,
        );
        return;
      }
      state.drafts = { ...state.drafts, spendChannel: channel };
      state.step = 'amount';
      await this.renderer.text(to, `Channel: ${channel}\nReply with amount (e.g. 2500).`);
      return;
    }

    if (state.step === 'amount') {
      const amount = Number(raw.replace(/[₹,\s]/g, ''));
      if (!Number.isFinite(amount) || amount <= 0) {
        await this.renderer.text(to, 'Enter a positive amount.');
        return;
      }
      state.drafts = { ...state.drafts, spendAmount: amount };
      state.step = 'date';
      await this.renderer.text(to, 'Reply with date YYYY-MM-DD or *today*.');
      return;
    }

    if (state.step === 'date') {
      let occurredOn: string | undefined;
      if (normalized !== 'today' && normalized !== 'skip') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
          await this.renderer.text(to, 'Use YYYY-MM-DD or *today*.');
          return;
        }
        occurredOn = raw.trim();
      }
      state.drafts = { ...state.drafts, spendDate: occurredOn };
      state.step = 'note';
      await this.renderer.text(to, 'Optional note — reply with text or *skip*.');
      return;
    }

    if (state.step === 'note') {
      const note = normalized === 'skip' ? undefined : raw.trim();
      const channel = String(state.drafts.spendChannel);
      const amount = Number(state.drafts.spendAmount);
      const occurredOn = state.drafts.spendDate as string | undefined;
      const { summary } = this.actions.prepareSpendCreate(state, {
        channel,
        amount,
        occurredOn,
        note,
      });
      this.enterConfirm(state, summary);
      await this.renderer.text(
        to,
        this.renderer.msg(state.locale, 'confirm_prompt', { summary }),
      );
    }
  }
}
