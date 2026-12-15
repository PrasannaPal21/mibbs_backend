import {
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Logger,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import type { Env } from '../../config/env.schema';
import {
  parseMetaWebhookPayload,
  verifyMetaSignature,
} from '../../providers/whatsapp/meta-signature.util';
import type { InboundMessage } from '../../providers/whatsapp/whatsapp.types';
import { EventDedupService } from './event-dedup.service';
import { OrchestratorService } from './orchestrator.service';

type RawBodyRequest = Request & { rawBody?: Buffer };

@ApiExcludeController()
@Public()
@Controller('webhook/whatsapp/meta')
export class MetaWebhookController {
  private readonly logger = new Logger(MetaWebhookController.name);

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly dedup: EventDedupService,
    private readonly orchestrator: OrchestratorService,
  ) {}

  @Get()
  verify(
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') token?: string,
    @Query('hub.challenge') challenge?: string,
  ) {
    const expected = this.config.get('WHATSAPP_META_VERIFY_TOKEN', { infer: true });
    if (mode === 'subscribe' && expected && token === expected && challenge) {
      this.logger.log('Meta webhook verified');
      return challenge;
    }
    this.logger.warn('Meta webhook verification failed');
    throw new ForbiddenException('Verification failed');
  }

  @Post()
  @HttpCode(200)
  async receive(
    @Req() req: RawBodyRequest,
    @Headers('x-hub-signature-256') signature?: string,
  ) {
    const appSecret = this.config.get('WHATSAPP_META_APP_SECRET', { infer: true }) || '';
    const rawBody =
      req.rawBody ??
      (typeof req.body === 'string'
        ? Buffer.from(req.body)
        : Buffer.from(JSON.stringify(req.body ?? {})));

    const check = verifyMetaSignature({
      appSecret,
      rawBody,
      signatureHeader: signature,
    });

    if (!check.ok) {
      this.logger.warn('Meta webhook signature rejected');
      throw new ForbiddenException('Invalid signature');
    }
    if (check.bypassed) {
      this.logger.warn(
        'Meta webhook accepted without signature (WHATSAPP_META_APP_SECRET empty) — local only',
      );
    }

    const parsed = parseMetaWebhookPayload(req.body);
    // Acknowledge immediately; process async
    setImmediate(() => {
      void this.dispatch(parsed);
    });

    return { received: true };
  }

  private async dispatch(
    messages: ReturnType<typeof parseMetaWebhookPayload>,
  ): Promise<void> {
    for (const msg of messages) {
      try {
        const first = await this.dedup.claim(msg.eventId);
        if (!first) {
          this.logger.debug(`Duplicate WhatsApp event skipped id=${msg.eventId.slice(0, 12)}…`);
          continue;
        }
        const inbound: InboundMessage = {
          provider: 'meta',
          eventId: msg.eventId,
          waSenderId: msg.waSenderId,
          phoneE164: msg.phoneE164,
          timestamp: msg.timestamp,
          kind: msg.kind,
          text: msg.text,
          buttonId: msg.buttonId,
          listRowId: msg.listRowId,
          rawType: msg.rawType,
        };
        await this.orchestrator.handleInbound(inbound);
      } catch (err) {
        this.logger.error(
          `Failed processing event ${msg.eventId?.slice(0, 12)}: ${(err as Error).message}`,
        );
      }
    }
  }
}
