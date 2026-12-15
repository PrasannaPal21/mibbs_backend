import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosError } from 'axios';
import type { Env } from '../../config/env.schema';
import { SendWhatsappInput, WhatsappProvider } from './whatsapp.interface';
import type { OutboundMessage, SendResult } from './whatsapp.types';

/**
 * WAHA (WhatsApp HTTP API) provider.
 *
 * WAHA runs as a Docker container exposing a REST API. This provider
 * communicates with it to send WhatsApp messages. Since WAHA uses a
 * personal WhatsApp account (via web.js), there is no concept of
 * pre-approved Business templates — all messages are sent as plain text.
 *
 * When a templateId is provided (e.g. "mibbs_plan_generated"), the
 * provider renders a human-readable text message from the template
 * name + params so the recipient still gets useful information.
 *
 * Required env vars (WHATSAPP_PROVIDER=waha):
 *   WAHA_BASE_URL  — Base URL of the WAHA instance (e.g. http://localhost:3000)
 *   WAHA_SESSION   — Session name to use (default: "default")
 *   WAHA_API_KEY   — Optional API key if WAHA is configured with authentication
 */
@Injectable()
export class WahaWhatsappService implements WhatsappProvider {
  private readonly logger = new Logger(WahaWhatsappService.name);
  private baseUrl: string;
  private session: string;
  private apiKey: string;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.baseUrl = (this.config.get('WAHA_BASE_URL', { infer: true }) || 'http://localhost:3000').replace(/\/+$/, '');
    this.session = this.config.get('WAHA_SESSION', { infer: true }) || 'default';
    this.apiKey = this.config.get('WAHA_API_KEY', { infer: true }) || '';

    this.logger.log(
      `WAHA WhatsApp: baseUrl=${this.baseUrl} session=${this.session} apiKey=${this.apiKey ? '✓' : '✗'}`,
    );
  }

  supportsDocuments(): boolean {
    return false;
  }

  async send(input: SendWhatsappInput): Promise<SendResult> {
    if (input.templateId) {
      return this.sendMessage({
        type: 'template',
        to: input.to,
        templateName: input.templateId,
        bodyParams: Array.isArray(input.params) ? input.params : undefined,
        tag: input.tag,
      });
    }
    return this.sendMessage({
      type: 'text',
      to: input.to,
      body: input.body ?? '',
      tag: input.tag,
    });
  }

  async sendMessage(message: OutboundMessage): Promise<SendResult> {
    const chatId = this.toChatId(message.to);
    const text =
      message.type === 'template'
        ? this.renderTemplateMessage(message.templateName, message.bodyParams)
        : this.toTextFallback(message);

    if (!text) {
      this.logger.warn(`WAHA send: empty message for ${chatId}, skipping`);
      return { success: false, data: { error: 'empty-message' } };
    }

    try {
      this.logger.debug(`WAHA send to=${chatId} type=${message.type}`);

      const payload: Record<string, unknown> = {
        chatId,
        text,
        session: this.session,
      };

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.apiKey) {
        headers['X-Api-Key'] = this.apiKey;
      }

      const response = await axios.post(`${this.baseUrl}/api/sendText`, payload, { headers });

      this.logger.debug(`WAHA response: ${JSON.stringify(response.data)}`);
      return { success: true, data: response.data };
    } catch (error: unknown) {
      if (error instanceof AxiosError) {
        this.logger.error(
          `WAHA Error (${error.response?.status ?? 'unknown'}): ${JSON.stringify(error.response?.data ?? error.message)}`,
        );
      } else if (error instanceof Error) {
        this.logger.error('WAHA Error: ' + error.message);
      } else {
        this.logger.error('WAHA Error: ' + String(error));
      }
      return { success: false, data: null };
    }
  }

  private toTextFallback(message: OutboundMessage): string {
    switch (message.type) {
      case 'text':
        return message.body;
      case 'buttons':
        return (
          message.fallbackText ??
          `${message.body}\n${message.buttons.map((b, i) => `${i + 1}. ${b.title}`).join('\n')}`
        );
      case 'list':
        return (
          message.fallbackText ??
          `${message.body}\n${message.sections
            .flatMap((s) => s.rows)
            .map((r, i) => `${i + 1}. ${r.title}`)
            .join('\n')}`
        );
      case 'document':
        return message.fallbackText ?? message.caption ?? message.link ?? message.filename;
      case 'link':
        return `${message.body}\n${message.url}`;
      case 'flow':
        return message.fallbackText;
      case 'template':
        return this.renderTemplateMessage(message.templateName, message.bodyParams);
      default:
        return '';
    }
  }

  /**
   * Convert an E.164 phone number (e.g. "+919840228021") to WAHA's chatId
   * format: "919840228021@c.us"
   */
  private toChatId(phone: string): string {
    const digits = phone.replace(/[^0-9]/g, '');
    return `${digits}@c.us`;
  }

  /**
   * Render a template-based notification as a readable text message.
   * This maps internal template names to user-friendly messages.
   */
  private renderTemplateMessage(
    templateId: string,
    params?: Array<string | number> | Record<string, unknown>,
  ): string {
    const p = Array.isArray(params) ? params : [];
    switch (templateId) {
      case 'mibbs_plan_generated':
        return (
          `🎉 *Your MIBBS Marketing Plan is Ready!*\n\n` +
          `Hi ${p[0] ?? 'there'}, your personalised marketing plan has been generated.\n\n` +
          `📊 *Monthly Budget:* ₹${p[1] ?? '—'}\n` +
          `📅 *Annual Budget:* ₹${p[2] ?? '—'}\n\n` +
          `Log in to your dashboard to view the full channel allocation and action plan.`
        );

      case 'mibbs_plan_created':
        return (
          `✅ *MIBBS Plan Created*\n\n` +
          `Hi ${p[0] ?? 'there'}, your marketing plan has been created successfully.\n` +
          `Monthly budget: ₹${p[1] ?? '—'}`
        );

      case 'mibbs_plan_updated':
        return (
          `🔄 *Budget Updated*\n\n` +
          `Your marketing budget has been revised to *₹${p[0] ?? '—'}*/month.*\n` +
          `All channel allocations have been recalculated.`
        );

      case 'mibbs_spend_logs':
        return (
          `✅ *Spend Recorded*\n\n` +
          `A new marketing expense has been logged:\n` +
          `Amount: *₹${p[0] ?? '—'}*\n` +
          `Channel: ${p[1] ?? '—'}`
        );

      case 'mibbs_spend_remove':
        return (
          `🗑️ *Spend Entry Removed*\n\n` +
          `A previously recorded expense has been removed:\n` +
          `Amount: ₹${p[0] ?? '—'}\n` +
          `Channel: ${p[1] ?? '—'}`
        );

      default:
        // Fallback: just return the template name + params as text
        return `[MIBBS] ${templateId}${p.length ? ': ' + p.join(', ') : ''}`;
    }
  }
}
