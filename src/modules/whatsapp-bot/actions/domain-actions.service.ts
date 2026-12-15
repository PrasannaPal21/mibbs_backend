import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { QuestionnaireService } from '../../questionnaire/questionnaire.service';
import { STEP_TITLES } from '../../questionnaire/questionnaire.constants';
import { MarketingPlansService } from '../../marketing-plans/marketing-plans.service';
import { SpendService } from '../../spend/spend.service';
import { UsersService } from '../../users/users.service';
import { ReportsService } from '../../reports/reports.service';
import { FeedbackService } from '../../feedback/feedback.service';
import { HandoffService } from '../handoff.service';
import { WhatsappAiService } from '../whatsapp-ai.service';
import type { ConversationState, PendingWriteAction } from '../whatsapp-bot.types';

@Injectable()
export class DomainActionsService {
  private readonly logger = new Logger(DomainActionsService.name);

  constructor(
    private readonly questionnaire: QuestionnaireService,
    private readonly plans: MarketingPlansService,
    private readonly spend: SpendService,
    private readonly users: UsersService,
    private readonly reports: ReportsService,
    private readonly feedback: FeedbackService,
    private readonly handoff: HandoffService,
    private readonly ai: WhatsappAiService,
  ) {}

  private pendingId() {
    return randomBytes(8).toString('hex');
  }

  async questionnaireStatus(userId: string): Promise<string> {
    const session = await this.questionnaire.getOrCreateSession(userId);
    if (session.isCompleted) {
      return 'Questionnaire already completed. You can view your plan from the menu.';
    }
    const title = STEP_TITLES[session.currentStep] ?? `Step ${session.currentStep}`;
    return `Questionnaire resume: step ${session.currentStep}/${session.totalSteps} — ${title}.\nReply with answers as key=value pairs (e.g. name=Lakshmi), or reply *web* for the full wizard.\nReply *review* to see saved answers, *submit* when ready (requires confirm).`;
  }

  async questionnaireSave(userId: string, step: number, data: Record<string, unknown>) {
    return this.questionnaire.saveStep(userId, step, data);
  }

  async questionnaireReview(userId: string): Promise<string> {
    const session = await this.questionnaire.getOrCreateSession(userId);
    const json = JSON.stringify(session.responses ?? {}, null, 0).slice(0, 1200);
    return `Saved answers (truncated):\n${json}\nCurrent step ${session.currentStep}/${session.totalSteps}. Reply *submit* to generate a plan (confirm required).`;
  }

  prepareQuestionnaireSubmit(state: ConversationState): PendingWriteAction {
    const pending: PendingWriteAction = {
      id: this.pendingId(),
      kind: 'questionnaire_submit',
      payload: {},
    };
    state.pendingWrite = pending;
    return pending;
  }

  async planSummary(userId: string): Promise<string> {
    const plan = await this.plans.getCurrent(userId);
    const alloc = Array.isArray(plan.allocations)
      ? (plan.allocations as Array<{ label?: string; amount?: number; percent?: number }>)
          .slice(0, 6)
          .map((a) => `• ${a.label}: ₹${Number(a.amount).toLocaleString('en-IN')} (${a.percent ?? '?'}%)`)
          .join('\n')
      : 'No allocations';
    return `Plan summary\nMonthly: ₹${Number(plan.monthlyBudget).toLocaleString('en-IN')}\nAnnual: ₹${Number(plan.annualBudget).toLocaleString('en-IN')}\n${alloc}\n\nReply *why <label>* for rationale, *web* for full charts.`;
  }

  async planWhy(userId: string, query: string): Promise<string> {
    const plan = await this.plans.getCurrent(userId);
    const needle = query.replace(/^why\s*/i, '').trim().toLowerCase();
    const rows = Array.isArray(plan.allocations)
      ? (plan.allocations as Array<{
          label?: string;
          amount?: number;
          percent?: number;
          intent?: string;
          channels?: Array<{ name?: string }>;
        }>)
      : [];
    const match =
      rows.find((r) => (r.label ?? '').toLowerCase().includes(needle)) ??
      rows.find((r) => (r.intent ?? '').toLowerCase().includes(needle));
    if (!match) {
      return `Could not find allocation matching "${needle}". Labels: ${rows.map((r) => r.label).join(', ')}`;
    }
    const channels = (match.channels ?? []).map((c) => c.name).filter(Boolean).join(', ');
    return `Why "${match.label}"?\nIntent: ${match.intent ?? 'n/a'}\nShare: ${match.percent ?? '?'}% (₹${Number(match.amount ?? 0).toLocaleString('en-IN')})\nChannels: ${channels || 'n/a'}\nThis comes from your questionnaire challenges/objectives via the decision engine — AI cannot change it.`;
  }

  prepareBudgetUpdate(
    state: ConversationState,
    planId: string,
    monthlyBudget: number,
  ): { pending: PendingWriteAction; summary: string } {
    const pending: PendingWriteAction = {
      id: this.pendingId(),
      kind: 'budget_update',
      payload: { planId, monthlyBudget },
    };
    state.pendingWrite = pending;
    return {
      pending,
      summary: `Update monthly budget to ₹${monthlyBudget.toLocaleString('en-IN')} (plan ${planId.slice(0, 8)}…)`,
    };
  }

  async previewBudget(userId: string, monthlyBudget: number) {
    const plan = await this.plans.getCurrent(userId);
    return this.prepareBudgetUpdate(
      { pendingWrite: undefined } as ConversationState,
      plan.id,
      monthlyBudget,
    );
  }

  prepareSpendCreate(
    state: ConversationState,
    payload: { channel: string; amount: number; occurredOn?: string; note?: string },
  ): { pending: PendingWriteAction; summary: string } {
    const pending: PendingWriteAction = {
      id: this.pendingId(),
      kind: 'spend_create',
      payload,
    };
    state.pendingWrite = pending;
    const summary = `Log spend ₹${payload.amount.toLocaleString('en-IN')} on ${payload.channel}${payload.occurredOn ? ` (${payload.occurredOn})` : ''}${payload.note ? ` — ${payload.note}` : ''}`;
    return { pending, summary };
  }

  async spendChannels(userId: string): Promise<string[]> {
    const listed = await this.spend.list(userId);
    return listed.channels;
  }

  async progressSummary(userId: string): Promise<string> {
    const compliance = await this.spend.getCompliance(userId);
    const listed = await this.spend.list(userId);
    const recent = listed.logs
      .slice(0, 5)
      .map((l) => `• ₹${l.amount} ${l.channel}`)
      .join('\n');
    return `Progress (${compliance.month})\nScore: ${Math.round(compliance.score)}%\nBudget: ₹${compliance.monthlyBudget.toLocaleString('en-IN')}\nRecent:\n${recent || 'No spend yet'}`;
  }

  async buildReport(
    userId: string,
  ): Promise<{ buffer: Buffer; planId: string; filename: string } | { handoffUrl: string }> {
    const plan = await this.plans.getCurrent(userId);
    const buffer = await this.reports.generatePlanPdf(userId, plan.id);
    return {
      buffer,
      planId: plan.id,
      filename: `mibbs-plan-${plan.id.slice(0, 8)}.pdf`,
    };
  }

  async reportHandoff(userId: string) {
    const plan = await this.plans.getCurrent(userId);
    return this.handoff.mint({
      userId,
      purpose: 'report_download',
      path: `/plan/${plan.id}`,
    });
  }

  prepareProfileUpdate(
    state: ConversationState,
    payload: {
      name?: string;
      businessName?: string;
      industry?: string;
      location?: string;
      yearsInBusiness?: string;
      marketingGoal?: string;
    },
  ): { pending: PendingWriteAction; summary: string } {
    const pending: PendingWriteAction = {
      id: this.pendingId(),
      kind: 'profile_update',
      payload,
    };
    state.pendingWrite = pending;
    const bits = Object.entries(payload)
      .filter(([, v]) => v !== undefined && String(v).trim())
      .map(([k, v]) => `${k}=${v}`);
    return { pending, summary: `Update profile: ${bits.join(', ')}` };
  }

  async profileSnapshot(userId: string): Promise<string> {
    const p = await this.users.getProfile(userId);
    return `Profile\nName: ${p.name}\nBusiness: ${p.businessProfile?.businessName ?? '—'}\nIndustry: ${p.businessProfile?.industry ?? '—'}\nLocation: ${p.businessProfile?.location ?? '—'}\nYears: ${p.businessProfile?.yearsInBusiness ?? '—'}\nGoal: ${p.businessProfile?.marketingGoal ?? '—'}\n\nReply field=value (e.g. businessName=My Shop). Broad edits → *web*.`;
  }

  prepareFeedback(
    state: ConversationState,
    rating: number,
    comments?: string,
  ): { pending: PendingWriteAction; summary: string } {
    const pending: PendingWriteAction = {
      id: this.pendingId(),
      kind: 'feedback_create',
      payload: { rating, comments },
    };
    state.pendingWrite = pending;
    return {
      pending,
      summary: `Submit feedback rating ${rating}/5${comments ? `: ${comments}` : ''}`,
    };
  }

  async askAi(userId: string, question: string) {
    return this.ai.answer(userId, question);
  }

  async mintHandoff(
    userId: string,
    purpose: Parameters<HandoffService['mint']>[0]['purpose'],
    path: string,
  ) {
    return this.handoff.mint({ userId, purpose, path });
  }

  frontendBase(): string {
    return this.handoff.frontendBase();
  }

  async getCurrentPlan(userId: string) {
    return this.plans.getCurrent(userId);
  }

  async getQuestionnaireSession(userId: string) {
    return this.questionnaire.getOrCreateSession(userId);
  }

  /**
   * Execute a confirmed pending write. Idempotent: if the same pending id was
   * already applied (tracked by caller clearing pendingWrite), this is a no-op.
   */
  async executePending(
    userId: string,
    pending: PendingWriteAction,
  ): Promise<{ summary: string }> {
    switch (pending.kind) {
      case 'spend_create': {
        const log = await this.spend.create(userId, pending.payload);
        return {
          summary: `Spend logged: ₹${log.amount} on ${log.channel}`,
        };
      }
      case 'budget_update': {
        const plan = await this.plans.updateBudget(
          userId,
          pending.payload.planId,
          pending.payload.monthlyBudget,
        );
        return {
          summary: `Budget updated to ₹${Number(plan.monthlyBudget).toLocaleString('en-IN')}/mo`,
        };
      }
      case 'profile_update': {
        await this.users.updateProfile(userId, pending.payload);
        return { summary: 'Profile updated' };
      }
      case 'feedback_create': {
        await this.feedback.create(userId, pending.payload);
        return { summary: `Thanks for rating ${pending.payload.rating}/5` };
      }
      case 'questionnaire_submit': {
        const result = await this.questionnaire.submit(userId);
        const plan = (result as { plan?: { monthlyBudget?: number } })?.plan;
        return {
          summary: plan?.monthlyBudget
            ? `Plan generated. Monthly budget ₹${Number(plan.monthlyBudget).toLocaleString('en-IN')}`
            : 'Questionnaire submitted and plan generated',
        };
      }
      default:
        this.logger.warn('Unknown pending write kind');
        return { summary: 'Nothing to do' };
    }
  }
}
