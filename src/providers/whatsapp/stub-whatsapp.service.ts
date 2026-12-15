import { Injectable, Logger } from '@nestjs/common';
import { SendWhatsappInput, WhatsappProvider } from './whatsapp.interface';
import type { OutboundMessage, SendResult } from './whatsapp.types';

@Injectable()
export class StubWhatsappService implements WhatsappProvider {
  private readonly logger = new Logger(StubWhatsappService.name);

  supportsDocuments(): boolean {
    return false;
  }

  async send(input: SendWhatsappInput): Promise<SendResult> {
    this.logger.debug(
      `StubWhatsapp send to=${this.maskPhone(input.to)} template=${input.templateId ?? 'none'}`,
    );
    return { success: true, data: { stub: true } };
  }

  async sendMessage(message: OutboundMessage): Promise<SendResult> {
    this.logger.debug(
      `StubWhatsapp sendMessage type=${message.type} to=${this.maskPhone(message.to)}`,
    );
    return { success: true, data: { stub: true, type: message.type } };
  }

  private maskPhone(to: string): string {
    const d = to.replace(/\D/g, '');
    return d.length <= 4 ? '****' : `***${d.slice(-4)}`;
  }
}
