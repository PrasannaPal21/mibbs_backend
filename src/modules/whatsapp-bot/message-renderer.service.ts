import { Inject, Injectable } from '@nestjs/common';
import {
  WHATSAPP_PROVIDER,
  type WhatsappProvider,
} from '../../providers/whatsapp/whatsapp.interface';
import type { OutboundMessage, WhatsappButton } from '../../providers/whatsapp/whatsapp.types';
import { t } from './i18n/messages';
import type { BotLocale } from './whatsapp-bot.types';

@Injectable()
export class MessageRendererService {
  constructor(@Inject(WHATSAPP_PROVIDER) private readonly whatsapp: WhatsappProvider) {}

  supportsDocuments(): boolean {
    return this.whatsapp.supportsDocuments();
  }

  async send(message: OutboundMessage) {
    return this.whatsapp.sendMessage(message);
  }

  async text(to: string, body: string, tag?: string) {
    return this.send({ type: 'text', to, body, tag });
  }

  async buttons(to: string, body: string, buttons: WhatsappButton[], tag?: string) {
    const fallbackText = `${body}\n${buttons.map((b, i) => `${i + 1}. ${b.title}`).join('\n')}`;
    return this.send({ type: 'buttons', to, body, buttons, fallbackText, tag });
  }

  async link(to: string, body: string, url: string, tag?: string) {
    return this.send({ type: 'link', to, body, url, tag });
  }

  async document(
    to: string,
    opts: { filename: string; buffer?: Buffer; link?: string; caption?: string; fallbackText?: string },
  ) {
    return this.send({
      type: 'document',
      to,
      filename: opts.filename,
      buffer: opts.buffer,
      link: opts.link,
      caption: opts.caption,
      fallbackText: opts.fallbackText,
    });
  }

  msg(locale: BotLocale, key: string, vars?: Record<string, string>) {
    return t(locale, key, vars);
  }

  toAddress(phoneE164: string | undefined, waSenderId: string): string {
    if (phoneE164?.startsWith('+')) return phoneE164;
    return `+${waSenderId.replace(/\D/g, '')}`;
  }
}
