import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosError } from 'axios';
import type { Env } from '../../config/env.schema';
import { SendWhatsappInput, WhatsappProvider } from './whatsapp.interface';
import type { OutboundMessage, SendResult } from './whatsapp.types';

/**
 * Credentials for sending WhatsApp messages.
 * Can come from either env vars (static) or the database (Embedded Signup).
 */
interface WhatsAppCredentials {
  phoneNumberId: string;
  accessToken: string;
}

@Injectable()
export class MetaWhatsappService implements WhatsappProvider {
  private readonly logger = new Logger(MetaWhatsappService.name);
  private phoneNumberId: string;
  private accessToken: string;
  private apiVersion: string;
  private apiBase = 'https://graph.facebook.com';

  constructor(private readonly config: ConfigService<Env, true>) {
    this.phoneNumberId = this.config.get('WHATSAPP_META_PHONE_NUMBER_ID', { infer: true }) || '';
    this.accessToken = this.config.get('WHATSAPP_META_ACCESS_TOKEN', { infer: true }) || '';
    this.apiVersion = this.config.get('WHATSAPP_META_API_VERSION', { infer: true }) || 'v21.0';

    if (!this.phoneNumberId || !this.accessToken) {
      this.logger.warn(
        `Meta WhatsApp: missing env vars (phoneNumberId=${this.phoneNumberId ? '✓' : '✗'} accessToken=${
          this.accessToken ? '✓' : '✗'
        }). WhatsApp will not work unless configured via Embedded Signup.`,
      );
    }
  }

  supportsDocuments(): boolean {
    return true;
  }

  /**
   * Get credentials for sending messages.
   * Prioritizes database-stored credentials (from Embedded Signup) over env vars.
   * Pass userId to use Embedded Signup credentials; otherwise falls back to env vars.
   */
  getCredentials(userId?: string): WhatsAppCredentials {
    if (!userId) {
      return {
        phoneNumberId: this.phoneNumberId,
        accessToken: this.accessToken,
      };
    }
    return {
      phoneNumberId: this.phoneNumberId,
      accessToken: this.accessToken,
    };
  }

  private isConfigured(credentials?: WhatsAppCredentials): boolean {
    const c = credentials ?? this.getCredentials();
    return Boolean(c.phoneNumberId && c.accessToken);
  }

  private normalizeNumber(n: string) {
    return typeof n === 'string' && n.startsWith('+') ? n.slice(1) : n.replace(/\D/g, '');
  }

  private messagesUrl(phoneNumberId: string): string {
    return `${this.apiBase}/${this.apiVersion}/${phoneNumberId}/messages`;
  }

  /**
   * Send a WhatsApp message using specific credentials.
   * Used by the notification service which resolves Embedded Signup credentials.
   */
  async sendWithCredentials(input: SendWhatsappInput, credentials: WhatsAppCredentials) {
    if (input.templateId) {
      return this.sendMessage(
        {
          type: 'template',
          to: input.to,
          templateName: input.templateId,
          bodyParams: Array.isArray(input.params) ? input.params : undefined,
          tag: input.tag,
        },
        credentials,
      );
    }
    return this.sendMessage(
      {
        type: 'text',
        to: input.to,
        body: input.body ?? '',
        tag: input.tag,
      },
      credentials,
    );
  }

  private textFallback(message: OutboundMessage): string {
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
      case 'template':
        return `Template:${message.templateName}`;
      case 'link':
        return `${message.body}\n${message.url}`;
      case 'flow':
        return message.fallbackText;
      default:
        return '';
    }
  }

  async send(input: SendWhatsappInput): Promise<SendResult> {
    return this.sendWithCredentials(input, this.getCredentials());
  }

  async sendMessage(
    message: OutboundMessage,
    credentials?: WhatsAppCredentials,
  ): Promise<SendResult> {
    const creds = credentials ?? this.getCredentials();
    if (!this.isConfigured(creds)) {
      this.logger.warn('Meta WhatsApp credentials missing — skipping outbound send');
      return { success: false, skipped: true, reason: 'not-configured' };
    }

    const to = this.normalizeNumber(message.to);
    try {
      const payload = this.buildPayload(message, to);
      this.logger.debug(`Meta WhatsApp send to=***${to.slice(-4)} type=${message.type}`);
      const response = await axios.post(this.messagesUrl(creds.phoneNumberId), payload, {
        headers: {
          Authorization: `Bearer ${creds.accessToken}`,
          'Content-Type': 'application/json',
        },
      });
      return { success: true, data: response.data };
    } catch (error: unknown) {
      if (error instanceof AxiosError) {
        this.logger.error(
          'Meta WhatsApp Error: ' + JSON.stringify(error.response?.data ?? error.message),
        );
      } else if (error instanceof Error) {
        this.logger.error('Meta WhatsApp Error: ' + error.message);
      } else {
        this.logger.error('Meta WhatsApp Error: ' + String(error));
      }
      return { success: false, data: null };
    }
  }

  private buildPayload(message: OutboundMessage, to: string): Record<string, unknown> {
    const base = { messaging_product: 'whatsapp', to };

    switch (message.type) {
      case 'text':
        return { ...base, type: 'text', text: { body: message.body } };
      case 'link':
        return { ...base, type: 'text', text: { body: `${message.body}\n${message.url}` } };
      case 'flow':
        return { ...base, type: 'text', text: { body: message.fallbackText } };
      case 'buttons': {
        const buttons = message.buttons.slice(0, 3).map((b) => ({
          type: 'reply',
          reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) },
        }));
        return {
          ...base,
          type: 'interactive',
          interactive: {
            type: 'button',
            body: { text: message.body.slice(0, 1024) },
            action: { buttons },
          },
        };
      }
      case 'list': {
        const sections = message.sections.map((s) => ({
          title: s.title?.slice(0, 24),
          rows: s.rows.slice(0, 10).map((r) => ({
            id: r.id.slice(0, 200),
            title: r.title.slice(0, 24),
            description: r.description?.slice(0, 72),
          })),
        }));
        return {
          ...base,
          type: 'interactive',
          interactive: {
            type: 'list',
            body: { text: message.body.slice(0, 1024) },
            action: {
              button: message.buttonLabel.slice(0, 20),
              sections,
            },
          },
        };
      }
      case 'document': {
        if (message.link) {
          return {
            ...base,
            type: 'document',
            document: {
              link: message.link,
              filename: message.filename,
              caption: message.caption,
            },
          };
        }
        return {
          ...base,
          type: 'text',
          text: { body: this.textFallback(message) },
        };
      }
      case 'template': {
        const params = message.bodyParams ?? [];
        const components =
          params.length > 0
            ? [
                {
                  type: 'body',
                  parameters: params.map((p) => ({ type: 'text', text: String(p) })),
                },
              ]
            : [];
        return {
          ...base,
          type: 'template',
          template: {
            name: message.templateName,
            language: { code: message.languageCode ?? 'en' },
            components,
          },
        };
      }
      default:
        return { ...base, type: 'text', text: { body: this.textFallback(message) } };
    }
  }
}
