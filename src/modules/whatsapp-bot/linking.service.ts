import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Locale, OtpPurpose } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { Env } from '../../config/env.schema';
import { OtpService } from '../auth/otp.service';
import { UsersService } from '../users/users.service';
import type { BotLocale } from './whatsapp-bot.types';
import { localeToPrisma } from './whatsapp-bot.types';

@Injectable()
export class LinkingService {
  private readonly logger = new Logger(LinkingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly otp: OtpService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async findLink(waSenderId: string) {
    return this.prisma.whatsAppLink.findUnique({ where: { waSenderId } });
  }

  async isOptedOut(waSenderId: string): Promise<boolean> {
    const link = await this.findLink(waSenderId);
    return Boolean(link?.optedOutAt);
  }

  async setOptOut(waSenderId: string, optedOut: boolean, locale?: BotLocale) {
    const link = await this.findLink(waSenderId);
    if (!link) return null;
    return this.prisma.whatsAppLink.update({
      where: { waSenderId },
      data: {
        optedOutAt: optedOut ? new Date() : null,
        ...(locale ? { locale: localeToPrisma(locale) } : {}),
      },
    });
  }

  async sendEmailOtp(email: string, purpose: OtpPurpose, userId?: string) {
    return this.otp.send({
      identifier: email.trim().toLowerCase(),
      purpose,
      userId,
    });
  }

  async verifyEmailOtp(email: string, code: string, purpose: OtpPurpose) {
    return this.otp.verify({
      identifier: email.trim().toLowerCase(),
      code,
      purpose,
    });
  }

  /**
   * Bind an existing account after email OTP. WhatsApp sender alone is insufficient.
   */
  async linkExistingAccount(options: {
    waSenderId: string;
    phoneE164: string;
    email: string;
    locale: BotLocale;
  }) {
    const email = options.email.trim().toLowerCase();
    const user = await this.users.findByEmail(email);
    if (!user) throw new NotFoundException('No MIBBS account for that email');

    const existingSender = await this.findLink(options.waSenderId);
    if (existingSender && existingSender.userId !== user.id) {
      throw new ConflictException('This WhatsApp number is linked to another account');
    }

    if (user.phoneE164 && user.phoneE164 !== options.phoneE164) {
      const other = await this.users.findByPhone(options.phoneE164);
      if (other && other.id !== user.id) {
        throw new ConflictException('Phone already used by another account');
      }
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        phoneE164: options.phoneE164,
        phoneVerified: new Date(),
        locale: localeToPrisma(options.locale),
      },
    });

    const link = await this.prisma.whatsAppLink.upsert({
      where: { waSenderId: options.waSenderId },
      create: {
        waSenderId: options.waSenderId,
        userId: user.id,
        phoneE164: options.phoneE164,
        locale: localeToPrisma(options.locale),
        verifiedAt: new Date(),
        optedOutAt: null,
      },
      update: {
        userId: user.id,
        phoneE164: options.phoneE164,
        locale: localeToPrisma(options.locale),
        verifiedAt: new Date(),
        optedOutAt: null,
      },
    });

    this.logger.log(`Linked WA sender ***${options.waSenderId.slice(-4)} to user ${user.id}`);
    return { userId: user.id, link };
  }

  /**
   * Create a new user after email OTP, bind WA phone, random password (handoff to set).
   */
  async createAndLinkAccount(options: {
    waSenderId: string;
    phoneE164: string;
    name: string;
    email: string;
    locale: BotLocale;
  }) {
    const email = options.email.trim().toLowerCase();
    const existing = await this.users.findByEmail(email);
    if (existing) throw new ConflictException('Email already registered — choose existing account');

    const phoneTaken = await this.users.findByPhone(options.phoneE164);
    if (phoneTaken) throw new ConflictException('Phone already registered');

    const rounds = this.config.get('BCRYPT_ROUNDS', { infer: true });
    const tempPassword = randomBytes(24).toString('base64url');
    const passwordHash = await bcrypt.hash(tempPassword, rounds);

    const user = await this.users.create({
      name: options.name.trim(),
      email,
      phoneE164: options.phoneE164,
      passwordHash,
      locale: localeToPrisma(options.locale) as Locale,
    });

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        phoneVerified: new Date(),
        emailVerified: new Date(),
      },
    });

    const link = await this.prisma.whatsAppLink.create({
      data: {
        waSenderId: options.waSenderId,
        userId: user.id,
        phoneE164: options.phoneE164,
        locale: localeToPrisma(options.locale),
        verifiedAt: new Date(),
      },
    });

    this.logger.log(`Created+linked user ${user.id} for WA ***${options.waSenderId.slice(-4)}`);
    return { userId: user.id, link, requiresPasswordSetup: true as const };
  }

  assertEmail(raw: string): string {
    const email = raw.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('Please reply with a valid email address');
    }
    return email;
  }
}
