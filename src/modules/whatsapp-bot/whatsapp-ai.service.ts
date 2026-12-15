import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema';
import { MarketingPlansService } from '../marketing-plans/marketing-plans.service';
import { SpendService } from '../spend/spend.service';
import { UsersService } from '../users/users.service';

/**
 * Read-only AI Q&A for WhatsApp. Never mutates plans/spend.
 * Uses OpenAI when configured; otherwise returns a grounded deterministic summary.
 */
@Injectable()
export class WhatsappAiService {
  private readonly logger = new Logger(WhatsappAiService.name);

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly users: UsersService,
    private readonly plans: MarketingPlansService,
    private readonly spend: SpendService,
  ) {}

  private async buildContext(userId: string): Promise<string> {
    const parts: string[] = [];
    try {
      const profile = await this.users.getProfile(userId);
      parts.push(
        `Profile: name=${profile.name}; business=${profile.businessProfile?.businessName ?? 'n/a'}; industry=${profile.businessProfile?.industry ?? 'n/a'}; location=${profile.businessProfile?.location ?? 'n/a'}`,
      );
    } catch {
      parts.push('Profile: unavailable');
    }

    try {
      const plan = await this.plans.getCurrent(userId);
      const alloc = Array.isArray(plan.allocations)
        ? (plan.allocations as Array<{ label?: string; amount?: number; percent?: number }>)
            .map((a) => `${a.label}: ₹${a.amount} (${a.percent ?? '?'}%)`)
            .join('; ')
        : 'n/a';
      parts.push(
        `Plan: monthly=₹${plan.monthlyBudget}; annual=₹${plan.annualBudget}; allocations=${alloc}`,
      );
    } catch {
      parts.push('Plan: none yet');
    }

    try {
      const compliance = await this.spend.getCompliance(userId);
      parts.push(`Compliance: score=${compliance.score ?? 'n/a'}`);
      const listed = await this.spend.list(userId);
      const recent = listed.logs
        .slice(0, 5)
        .map((l) => `${l.channel}:₹${l.amount}`)
        .join('; ');
      parts.push(`Recent spend: ${recent || 'none'}`);
    } catch {
      parts.push('Spend: unavailable');
    }

    return parts.join('\n');
  }

  async answer(userId: string, question: string): Promise<string> {
    const q = question.trim().slice(0, 1000);
    if (!q) return 'Please ask a question about your MIBBS data.';

    const context = await this.buildContext(userId);
    const apiKey = this.config.get('OPENAI_API_KEY', { infer: true });
    const model = this.config.get('OPENAI_MODEL', { infer: true });

    if (!apiKey) {
      return this.deterministicAnswer(q, context);
    }

    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: 400,
          messages: [
            {
              role: 'system',
              content:
                'You are MIBBS WhatsApp assistant. Answer ONLY from the provided user context. Do not invent numbers. Never change plans or spend — tell the user to use menu actions for writes. Keep answers under 800 characters. If unsure, say so and suggest the web app.',
            },
            {
              role: 'user',
              content: `Context:\n${context}\n\nQuestion: ${q}`,
            },
          ],
        }),
      });
      if (!res.ok) {
        this.logger.warn(`OpenAI error status=${res.status}`);
        return this.deterministicAnswer(q, context);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data.choices?.[0]?.message?.content?.trim();
      return text || this.deterministicAnswer(q, context);
    } catch (err) {
      this.logger.warn(`OpenAI call failed: ${(err as Error).message}`);
      return this.deterministicAnswer(q, context);
    }
  }

  private deterministicAnswer(question: string, context: string): string {
    const lower = question.toLowerCase();
    if (lower.includes('budget') || lower.includes('plan')) {
      const line = context.split('\n').find((l) => l.startsWith('Plan:'));
      return line
        ? `${line}\n(For edits use menu → Change budget. AI cannot change your plan.)`
        : 'No plan found yet. Complete the questionnaire from the menu.';
    }
    if (lower.includes('spend') || lower.includes('compliance') || lower.includes('progress')) {
      const lines = context.split('\n').filter((l) => l.startsWith('Compliance:') || l.startsWith('Recent spend:'));
      return lines.join('\n') || 'No spend data yet. Log spend from the menu.';
    }
    return `Here is a short snapshot of your data:\n${context}\n\nAsk about budget, plan, or spend — or reply *menu*.`;
  }
}
