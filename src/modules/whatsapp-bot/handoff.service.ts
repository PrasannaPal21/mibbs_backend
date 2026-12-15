import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { RedisService } from '../../common/redis/redis.service';
import { TokensService } from '../auth/tokens.service';
import type { Env } from '../../config/env.schema';

export type HandoffPurpose =
  | 'charts'
  | 'plan_detail'
  | 'profile_edit'
  | 'password'
  | 'security'
  | 'signup_password'
  | 'report_download'
  | 'identity'
  | 'general';

interface HandoffPayload {
  userId: string;
  purpose: HandoffPurpose;
  path: string;
  createdAt: string;
}

@Injectable()
export class HandoffService {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly tokens: TokensService,
  ) {}

  private key(token: string) {
    return `wa:handoff:${token}`;
  }

  private ttl(): number {
    return this.config.get('WHATSAPP_HANDOFF_TTL_SEC', { infer: true });
  }

  frontendBase(): string {
    const explicit = this.config.get('FRONTEND_BASE_URL', { infer: true })?.trim();
    if (explicit) return explicit.replace(/\/$/, '');
    const origins = this.config.get('CORS_ORIGINS', { infer: true });
    return (origins[0] ?? 'http://localhost:3000').replace(/\/$/, '');
  }

  async mint(options: {
    userId: string;
    purpose: HandoffPurpose;
    path: string;
  }): Promise<{ token: string; url: string; expiresInSec: number }> {
    const token = randomBytes(32).toString('base64url');
    const payload: HandoffPayload = {
      userId: options.userId,
      purpose: options.purpose,
      path: options.path.startsWith('/') ? options.path : `/${options.path}`,
      createdAt: new Date().toISOString(),
    };
    const expiresInSec = this.ttl();
    await this.redis.client.set(this.key(token), JSON.stringify(payload), 'EX', expiresInSec);
    const url = `${this.frontendBase()}/handoff?t=${encodeURIComponent(token)}`;
    return { token, url, expiresInSec };
  }

  async redeemForUser(
    token: string,
    emailLookup: (userId: string) => Promise<string | null>,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    accessExpiresIn: string;
    path: string;
    purpose: HandoffPurpose;
    userId: string;
  }> {
    if (!token?.trim()) throw new BadRequestException('Missing handoff token');
    const raw = await this.redis.client.get(this.key(token));
    if (!raw) throw new UnauthorizedException('Handoff link expired or already used');
    await this.redis.client.del(this.key(token));

    let payload: HandoffPayload;
    try {
      payload = JSON.parse(raw) as HandoffPayload;
    } catch {
      throw new UnauthorizedException('Invalid handoff token');
    }

    const email = (await emailLookup(payload.userId)) ?? 'user@mibbs.app';
    const issued = await this.tokens.issueForUser(payload.userId, email);
    return {
      accessToken: issued.accessToken,
      refreshToken: issued.refreshToken,
      accessExpiresIn: issued.accessExpiresIn,
      path: payload.path,
      purpose: payload.purpose,
      userId: payload.userId,
    };
  }
}
