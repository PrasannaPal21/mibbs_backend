import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../common/redis/redis.service';
import type { Env } from '../../config/env.schema';

@Injectable()
export class EventDedupService {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private key(eventId: string) {
    return `wa:event:${eventId}`;
  }

  /**
   * Returns true if this is the first time we see the event (caller should process).
   * Returns false if duplicate (caller should skip writes).
   */
  async claim(eventId: string): Promise<boolean> {
    if (!eventId) return false;
    const ttl = this.config.get('WHATSAPP_EVENT_DEDUP_TTL_SEC', { infer: true });
    const result = await this.redis.client.set(this.key(eventId), '1', 'EX', ttl, 'NX');
    return result === 'OK';
  }

  async wasProcessed(eventId: string): Promise<boolean> {
    const v = await this.redis.client.get(this.key(eventId));
    return v !== null;
  }
}
