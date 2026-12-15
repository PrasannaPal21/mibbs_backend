import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosError } from 'axios';
import type { Env } from '../../config/env.schema';
import { SendWhatsappInput, WhatsappProvider } from './whatsapp.interface';
import type { OutboundMessage, SendResult } from './whatsapp.types';

/**
 * MSG91 WhatsApp v5 provider.
 *
 * Uses the MSG91 WhatsApp Outbound Message API to send template-based
 * WhatsApp messages (required for business-initiated conversations).
 *
 * Endpoint: POST https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/
 *
 * Required env vars (WHATSAPP_PROVIDER=msg91):
 *   MSG91_WHATSAPP_AUTH_KEY
 *   MSG91_WHATSAPP_INTEGRATED_NUMBER
 *   MSG91_WHATSAPP_NAMESPACE
 */
@Injectable()
export class Msg91WhatsappService implements WhatsappProvider {
  private readonly logger = new Logger(Msg91WhatsappService.name);
  private authKey: string;
  private integratedNumber: string;
  private namespace: string;
  private apiBase: string;
  private defaultTemplateId: string;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.authKey = this.config.get('MSG91_WHATSAPP_AUTH_KEY', { infer: true }) || '';
    this.integratedNumber = this.normalizeNumber(
      this.config.get('MSG91_WHATSAPP_INTEGRATED_NUMBER', { infer: true }) || '',
    );
    this.namespace = this.config.get('MSG91_WHATSAPP_NAMESPACE', { infer: true }) || '';
    this.apiBase =
      this.config.get('MSG91_WHATSAPP_API_URL', { infer: true }) ||
      'https://api.msg91.com/api/v5/whatsapp';
    this.defaultTemplateId = this.config.get('MSG91_WHATSAPP_TEMPLATE_ID', { infer: true }) || '';

    if (!this.authKey || !this.integratedNumber || !this.namespace) {
      this.logger.warn(
        `MSG91 WhatsApp: missing env vars (authKey=${this.authKey ? '✓' : '✗'} integratedNumber=${
          this.integratedNumber ? '✓' : '✗'
        } namespace=${this.namespace ? '✓' : '✗'}). WhatsApp will not work.`,
      );
    }
  }

  supportsDocuments(): boolean {
    return false;
  }

  private normalizeNumber(n: string): string {
    return typeof n === 'string' && n.startsWith('+') ? n.slice(1) : n;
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
            .flatMap((s) => s.rows.map((r, i) => `${i + 1}. ${r.title}`))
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
    if (input.templateId) {
      return this.sendMessage({
        type: 'template',
        to: input.to,
        templateName: input.templateId,
        bodyParams: Array.isArray(input.params) ? input.params : undefined,
        tag: input.tag,
      });
    }
    // MSG91 business outbound requires templates — refuse free-form via send()
    this.logger.warn(
      `No templateId provided for ${this.normalizeNumber(input.to)} — WhatsApp requires a template for outbound messages`,
    );
    return {
      success: false,
      data: { error: 'templateId is required for WhatsApp outbound messages' },
    };
  }

  async sendMessage(message: OutboundMessage): Promise<SendResult> {
    const to = this.normalizeNumber(message.to);

    // Interactive / free-form bot replies: MSG91 Cloud templates cannot express
    // buttons/lists. Fall back to logging + failed send so callers can hand off.
    if (message.type !== 'template') {
      const text = this.toTextFallback(message);
      this.logger.warn(
        `MSG91 WhatsApp cannot send free-form type=${message.type} to=***${to.slice(-4)}; ` +
          `use Meta/WAHA for conversational bot. Fallback text length=${text.length}`,
      );
      // If a default template exists, do not silently misuse it for arbitrary text.
      return {
        success: false,
        skipped: true,
        reason: 'msg91-templates-only',
        data: { fallbackText: text },
      };
    }

    const templateName = message.templateName || this.defaultTemplateId;
    if (!templateName) {
      return { success: false, data: { error: 'template name required' } };
    }

    try {
      const components: Record<string, { type: string; value: string; parameter_name?: string }> =
        {};
      const params = message.bodyParams ?? [];
      for (let i = 0; i < params.length; i++) {
        components[`body_${i + 1}`] = {
          type: 'text',
          value: String(params[i]),
        };
      }

      const payload = {
        integrated_number: this.integratedNumber,
        content_type: 'template',
        payload: {
          messaging_product: 'whatsapp',
          type: 'template',
          template: {
            name: templateName,
            language: {
              code: 'en_US',
              policy: 'deterministic',
            },
            namespace: this.namespace,
            to_and_components: [
              {
                to: [to],
                components,
              },
            ],
          },
        },
      };

      const url = this.apiBase.endsWith('/')
        ? `${this.apiBase}whatsapp-outbound-message/bulk/`
        : `${this.apiBase}/whatsapp-outbound-message/bulk/`;

      this.logger.log(`MSG91 WhatsApp v5 send: url=${url} to=***${to.slice(-4)} template=${templateName}`);
      const response = await axios.post(url, payload, {
        headers: {
          authkey: this.authKey,
          'Content-Type': 'application/json',
        },
      });

      this.logger.log(`MSG91 WhatsApp v5 response: ${JSON.stringify(response.data)}`);
      return { success: true, data: response.data };
    } catch (error: unknown) {
      if (error instanceof AxiosError) {
        this.logger.error(
          'MSG91 WhatsApp v5 Error: ' + JSON.stringify(error.response?.data ?? error.message),
        );
      } else if (error instanceof Error) {
        this.logger.error('MSG91 WhatsApp v5 Error: ' + error.message);
      } else {
        this.logger.error('MSG91 WhatsApp v5 Error: ' + String(error));
      }
      return { success: false, data: null };
    }
  }
}
