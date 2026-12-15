/**
 * Provider-neutral WhatsApp message shapes.
 * Adapters map these to Meta / MSG91 / stub payloads and fall back to text
 * when interactive features are unavailable.
 */

export type WhatsappLocaleCode = 'en' | 'hi' | 'te';

export interface WhatsappButton {
  id: string;
  title: string;
}

export interface WhatsappListRow {
  id: string;
  title: string;
  description?: string;
}

export interface WhatsappListSection {
  title?: string;
  rows: WhatsappListRow[];
}

export type OutboundMessage =
  | {
      type: 'text';
      to: string;
      body: string;
      tag?: string;
    }
  | {
      type: 'buttons';
      to: string;
      body: string;
      buttons: WhatsappButton[];
      /** Plain-text fallback when buttons are unsupported */
      fallbackText?: string;
      tag?: string;
    }
  | {
      type: 'list';
      to: string;
      body: string;
      buttonLabel: string;
      sections: WhatsappListSection[];
      fallbackText?: string;
      tag?: string;
    }
  | {
      type: 'document';
      to: string;
      filename: string;
      /** Local buffer — Meta adapter uploads when credentials exist */
      buffer?: Buffer;
      /** Or a public HTTPS URL */
      link?: string;
      caption?: string;
      /** Fallback when document send is unsupported */
      fallbackText?: string;
      tag?: string;
    }
  | {
      type: 'template';
      to: string;
      templateName: string;
      languageCode?: string;
      bodyParams?: Array<string | number>;
      tag?: string;
    }
  | {
      type: 'link';
      to: string;
      body: string;
      url: string;
      tag?: string;
    }
  | {
      type: 'flow';
      to: string;
      body: string;
      flowId?: string;
      /** Flows are optional; always provide text fallback */
      fallbackText: string;
      tag?: string;
    };

export interface InboundMessage {
  provider: 'meta' | 'msg91' | 'unknown';
  /** Provider event / message id for deduplication */
  eventId: string;
  /** WhatsApp sender id (digits) */
  waSenderId: string;
  /** E.164 when known */
  phoneE164?: string;
  timestamp?: string;
  kind: 'text' | 'button_reply' | 'list_reply' | 'interactive' | 'unknown';
  text?: string;
  buttonId?: string;
  listRowId?: string;
  rawType?: string;
}

export interface SendResult {
  success: boolean;
  data?: unknown;
  skipped?: boolean;
  reason?: string;
}
