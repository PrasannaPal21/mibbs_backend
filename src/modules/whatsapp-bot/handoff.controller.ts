import { Body, Controller, HttpCode, Post, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import type { Env } from '../../config/env.schema';
import { UsersService } from '../users/users.service';
import { HandoffService } from './handoff.service';

class RedeemHandoffDto {
  @IsString()
  @MinLength(16)
  token!: string;
}

const REFRESH_COOKIE = 'mibbs.rt';

@ApiTags('whatsapp')
@Controller('whatsapp/handoff')
export class HandoffController {
  constructor(
    private readonly handoff: HandoffService,
    private readonly users: UsersService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private cookieOptions(maxAgeMs?: number) {
    const isProd = this.config.get('NODE_ENV', { infer: true }) === 'production';
    const apiPrefix = this.config.get('API_PREFIX', { infer: true });
    const secureConfig = this.config.get('COOKIE_SECURE', { infer: true });
    const sameSite = this.config.get('COOKIE_SAMESITE', { infer: true });
    const domain = this.config.get('COOKIE_DOMAIN', { infer: true });
    const secure = secureConfig === 'auto' ? isProd : secureConfig === 'true';
    return {
      httpOnly: true as const,
      secure,
      sameSite,
      path: `/${apiPrefix}/auth`,
      maxAge: maxAgeMs,
      ...(domain ? { domain } : {}),
    };
  }

  @Public()
  @Post('redeem')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Redeem a single-use WhatsApp web handoff token for a short-lived session',
  })
  @ApiOkResponse({ description: 'Access + refresh tokens and redirect path' })
  async redeem(@Body() dto: RedeemHandoffDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.handoff.redeemForUser(dto.token, async (userId) => {
      const user = await this.users.findById(userId);
      return user?.email ?? null;
    });

    // Mirror auth cookie so subsequent /auth/refresh works cross-site.
    const refreshTtl = this.config.get('JWT_REFRESH_TTL', { infer: true });
    const m = refreshTtl.match(/^(\d+)([smhd])$/);
    const n = m ? Number(m[1]) : 30;
    const unit = m?.[2] ?? 'd';
    const mult =
      unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
    res.cookie(REFRESH_COOKIE, result.refreshToken, this.cookieOptions(n * mult));

    return {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      accessExpiresIn: result.accessExpiresIn,
      path: result.path,
      purpose: result.purpose,
    };
  }
}
