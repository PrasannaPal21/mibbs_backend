# WhatsApp Cloud API — MIBBS integration

## What is implemented (code)

- Provider-neutral outbound interface (`text`, `buttons`, `list`, `document`, `template`, `link`) with text fallbacks.
- Adapters: `stub` (default), `msg91` (existing outbound notifications), `meta` (Cloud API scaffold).
- Meta webhook scaffold:
  - `GET /v1/webhook/whatsapp/meta` — hub challenge verification via `WHATSAPP_META_VERIFY_TOKEN`
  - `POST /v1/webhook/whatsapp/meta` — HMAC-SHA256 signature check via `WHATSAPP_META_APP_SECRET` when set
  - Fast 200 ack + async processing; Redis event-ID deduplication
- Conversation orchestration (locale, linking, MVP flows, confirm/cancel writes, opt-out)
- Durable `WhatsAppLink` (sender → user) — a WhatsApp number alone never unlocks an account
- Short-lived opaque web handoff tokens (`/v1/whatsapp/handoff/redeem`)

## What is NOT done (manual / ops)

This codebase does **not** register phone numbers, create a WABA, submit message templates, or send production Meta traffic. Defaults keep `WHATSAPP_PROVIDER=stub` so local/dev never calls Graph.

### Current providers in code

| Provider (`WHATSAPP_PROVIDER`) | Role |
| --- | --- |
| `stub` (default for local bot foundation) | Logs outbound; no network |
| `msg91` | Template-based outbound (notifications / OTP best-effort) |
| `waha` | WAHA Docker HTTP API — free-form text via personal/web session |
| `meta` | Cloud API adapter + webhook + Embedded Signup helpers |

**Do not assume** the production phone number is free to register on Cloud API, or that Business App + Cloud API coexistence is allowed for your account. Domain bot logic is provider-neutral.

Preserve MSG91 / WAHA when enabling Meta for conversational traffic.

## Required Meta values (store as secrets)

| Env var | Purpose |
| --- | --- |
| `WHATSAPP_PROVIDER=meta` | Select Meta adapter |
| `WHATSAPP_META_PHONE_NUMBER_ID` | Cloud API phone number ID |
| `WHATSAPP_META_ACCESS_TOKEN` | System user / permanent token |
| `WHATSAPP_META_APP_SECRET` | App secret for webhook signature validation |
| `WHATSAPP_META_VERIFY_TOKEN` | Arbitrary string you configure in the Meta webhook UI |
| `WHATSAPP_META_API_VERSION` | Graph API version (e.g. `v21.0`) — not hard-coded in sends |
| `WHATSAPP_META_WABA_ID` | WhatsApp Business Account ID (ops reference) |
| `WHATSAPP_META_TEMPLATE_*` | Approved template names for off-session proactive sends |
| `FRONTEND_BASE_URL` | Base URL for handoff links |

## Manual setup sequence (ops)

1. Confirm Meta Business Portfolio + WhatsApp Business Account (WABA) ownership.
2. Create / select a Meta Developer app with WhatsApp product.
3. Decide phone-number strategy (new Cloud API number vs migration). Do **not** assume Business App + Cloud API coexistence without Meta eligibility checks.
4. Add the phone number to the WABA and complete Cloud API registration only when the number is eligible.
5. Generate a permanent access token (system user) and note the phone number ID.
6. Configure webhook callback URL: `https://<api-host>/v1/webhook/whatsapp/meta`
7. Set verify token to match `WHATSAPP_META_VERIFY_TOKEN`; subscribe to `messages`.
8. Put `WHATSAPP_META_APP_SECRET`, access token, and phone number ID into the host secret store (never git).
9. Submit / approve message templates for OTP and proactive notifications; copy names into `WHATSAPP_META_TEMPLATE_*`.
10. Set `WHATSAPP_PROVIDER=meta` in the deploy environment and smoke-test with a non-production recipient first.

## Webhook security

- When `WHATSAPP_META_APP_SECRET` is set, invalid or missing `X-Hub-Signature-256` is rejected.
- When the secret is empty (local stub), POSTs are accepted with a warning — never ship production without the secret.
- Logs must not include access tokens, app secrets, OTP codes, or full message bodies with PII.

## Off-session messaging

Outside the 24-hour customer care window, free-form text is not permitted. Use the template abstraction (`OutboundMessage` type `template`) and approved template names. Do not assume free-form delivery always works.

## Local testing

```bash
WHATSAPP_PROVIDER=stub
# leave Meta secrets empty
npm run test
```

No live Meta or MSG91 calls are made in unit tests.
