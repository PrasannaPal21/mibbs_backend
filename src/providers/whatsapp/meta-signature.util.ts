import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Validate Meta Cloud API webhook signature (X-Hub-Signature-256).
 * Returns false when signature is missing/invalid.
 * When appSecret is empty, returns { ok: true, bypassed: true } so local stub
 * mode can accept payloads with a warning at the call site.
 */
export function verifyMetaSignature(options: {
  appSecret: string;
  rawBody: Buffer | string;
  signatureHeader: string | undefined;
}): { ok: boolean; bypassed?: boolean } {
  const secret = options.appSecret?.trim() ?? '';
  if (!secret) {
    return { ok: true, bypassed: true };
  }

  const header = options.signatureHeader?.trim() ?? '';
  if (!header.startsWith('sha256=')) {
    return { ok: false };
  }

  const expectedHex = header.slice('sha256='.length);
  const raw =
    typeof options.rawBody === 'string'
      ? Buffer.from(options.rawBody, 'utf8')
      : options.rawBody;

  const computed = createHmac('sha256', secret).update(raw).digest('hex');

  try {
    const a = Buffer.from(computed, 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    if (a.length !== b.length) return { ok: false };
    return { ok: timingSafeEqual(a, b) };
  } catch {
    return { ok: false };
  }
}

/** Extract inbound messages from a Meta webhook POST body. */
export function parseMetaWebhookPayload(body: unknown): Array<{
  eventId: string;
  waSenderId: string;
  phoneE164?: string;
  timestamp?: string;
  kind: 'text' | 'button_reply' | 'list_reply' | 'interactive' | 'unknown';
  text?: string;
  buttonId?: string;
  listRowId?: string;
  rawType?: string;
}> {
  const out: ReturnType<typeof parseMetaWebhookPayload> = [];
  if (!body || typeof body !== 'object') return out;

  const entries = (body as { entry?: unknown }).entry;
  if (!Array.isArray(entries)) return out;

  for (const entry of entries) {
    const changes = (entry as { changes?: unknown })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value = (change as { value?: { messages?: unknown[]; contacts?: Array<{ wa_id?: string }> } })
        ?.value;
      const messages = value?.messages;
      if (!Array.isArray(messages)) continue;
      const contactWa = value?.contacts?.[0]?.wa_id;

      for (const msg of messages) {
        const m = msg as {
          id?: string;
          from?: string;
          timestamp?: string;
          type?: string;
          text?: { body?: string };
          interactive?: {
            type?: string;
            button_reply?: { id?: string; title?: string };
            list_reply?: { id?: string; title?: string };
          };
          button?: { payload?: string; text?: string };
        };

        const waSenderId = String(m.from ?? contactWa ?? '').replace(/\D/g, '');
        if (!waSenderId || !m.id) continue;

        let kind: 'text' | 'button_reply' | 'list_reply' | 'interactive' | 'unknown' = 'unknown';
        let text: string | undefined;
        let buttonId: string | undefined;
        let listRowId: string | undefined;

        if (m.type === 'text') {
          kind = 'text';
          text = m.text?.body;
        } else if (m.type === 'interactive') {
          if (m.interactive?.type === 'button_reply') {
            kind = 'button_reply';
            buttonId = m.interactive.button_reply?.id;
            text = m.interactive.button_reply?.title;
          } else if (m.interactive?.type === 'list_reply') {
            kind = 'list_reply';
            listRowId = m.interactive.list_reply?.id;
            text = m.interactive.list_reply?.title;
          } else {
            kind = 'interactive';
          }
        } else if (m.type === 'button') {
          kind = 'button_reply';
          buttonId = m.button?.payload;
          text = m.button?.text;
        }

        const phoneE164 = waSenderId ? `+${waSenderId}` : undefined;
        out.push({
          eventId: m.id,
          waSenderId,
          phoneE164,
          timestamp: m.timestamp,
          kind,
          text,
          buttonId,
          listRowId,
          rawType: m.type,
        });
      }
    }
  }

  return out;
}
