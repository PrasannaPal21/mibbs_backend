import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseMetaWebhookPayload, verifyMetaSignature } from './meta-signature.util';

describe('verifyMetaSignature', () => {
  it('bypasses when app secret is empty', () => {
    const result = verifyMetaSignature({
      appSecret: '',
      rawBody: Buffer.from('{}'),
      signatureHeader: undefined,
    });
    expect(result).toEqual({ ok: true, bypassed: true });
  });

  it('rejects missing signature when secret is set', () => {
    const result = verifyMetaSignature({
      appSecret: 'test-secret',
      rawBody: Buffer.from('{"a":1}'),
      signatureHeader: undefined,
    });
    expect(result.ok).toBe(false);
  });

  it('accepts a valid sha256 signature', () => {
    const secret = 'test-secret';
    const rawBody = Buffer.from('{"object":"whatsapp_business_account"}');
    const hex = createHmac('sha256', secret).update(rawBody).digest('hex');
    const result = verifyMetaSignature({
      appSecret: secret,
      rawBody,
      signatureHeader: `sha256=${hex}`,
    });
    expect(result).toEqual({ ok: true });
  });

  it('rejects an invalid signature', () => {
    const result = verifyMetaSignature({
      appSecret: 'test-secret',
      rawBody: Buffer.from('payload'),
      signatureHeader: 'sha256=deadbeef',
    });
    expect(result.ok).toBe(false);
  });
});

describe('parseMetaWebhookPayload', () => {
  it('extracts text messages', () => {
    const body = {
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ wa_id: '919999000111' }],
                messages: [
                  {
                    id: 'wamid.ABC',
                    from: '919999000111',
                    timestamp: '1710000000',
                    type: 'text',
                    text: { body: 'menu' },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const parsed = parseMetaWebhookPayload(body);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      eventId: 'wamid.ABC',
      waSenderId: '919999000111',
      phoneE164: '+919999000111',
      kind: 'text',
      text: 'menu',
    });
  });

  it('extracts button replies', () => {
    const body = {
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: 'wamid.BTN',
                    from: '911234567890',
                    type: 'interactive',
                    interactive: {
                      type: 'button_reply',
                      button_reply: { id: 'confirm', title: 'Confirm' },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const parsed = parseMetaWebhookPayload(body);
    expect(parsed[0].kind).toBe('button_reply');
    expect(parsed[0].buttonId).toBe('confirm');
  });

  it('returns empty for malformed bodies', () => {
    expect(parseMetaWebhookPayload(null)).toEqual([]);
    expect(parseMetaWebhookPayload({})).toEqual([]);
  });
});
