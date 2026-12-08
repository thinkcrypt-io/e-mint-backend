# WhatsApp for the social bot

The social bot answers on Messenger and Instagram today (README.md). This plan adds **WhatsApp**: the project's chatbot
answers messages people send to the business's WhatsApp number, with the same reply() as the website chat (same AI,
instructions, knowledge, leads and handover).

In mint-tenant, **AI → Social bot** now has two tabs:

- **Facebook & Instagram**: Connect Facebook, plus "Use my own Meta app".
- **WhatsApp**: Connect WhatsApp, plus "Use my own WhatsApp app". Each comes with step-by-step instructions, and a "Before
  you start" box covering the number, the 24-hour window and pricing.

## How it works

```
Mint's app ("Mint Social", 2895710427230823, already has WhatsApp Business messaging)

Tenant ── Connect WhatsApp ──▶ Embedded Signup popup (FB JS SDK, FB.login with META_WA_CONFIG_ID)
        the person picks or creates a business portfolio, a WhatsApp Business account (WABA) and a phone number,
        and verifies the number by SMS or call
        ◀── code + { waba_id, phone_number_id } (postMessage WA_EMBEDDED_SIGNUP)
panel ──▶ POST chatbot/whatsapp/signup { code, wabaId?, phoneNumberId? }
backend: code → business token (Business Integration System User, doesn't expire)
         debug_token granular_scopes → the WABAs it may use → their phone numbers (kept 15 min, sealed)
panel shows the numbers, then: pick one + a 6-digit PIN ──▶ POST chatbot/whatsapp/numbers
backend: POST /<waba>/subscribed_apps (Meta now sends the WABA's messages to Mint's app)
         POST /<phone>/register { pin } (needed once for Cloud API; "already registered" is fine)
         WhatsAppConnection { phoneNumberId (unique), wabaId, number, name, token sealed, project }

Someone writes on WhatsApp
   ──▶ Meta ──▶ POST /public/meta   object: whatsapp_business_account (same webhook and signature as the Page events)
               changes[].value.metadata.phone_number_id ──▶ WhatsAppConnection ──▶ project
               mark read + typing ─▶ reply() ─▶ POST /<phone>/messages (text, at most 4096 characters a message)

Own app (Advanced): the project's own Meta app with the WhatsApp product
   ──▶ POST /public/whatsapp/<project id>   signed with the project's App secret, verify token from the panel
```

## Decisions

- **W1: Same Mint app, same webhook.** Mint Social already has the WhatsApp use case. WhatsApp events are a third
  `object` (`whatsapp_business_account`) on `/public/meta`, signed with `META_APP_SECRET`.
  - New env var `META_WA_CONFIG_ID`: the Facebook Login for Business configuration of type *WhatsApp Embedded
    Signup*.
  - Connect WhatsApp shows "not available yet" until the server has it.
- **W2: Embedded Signup through the JS SDK.** Meta only gives the WABA and phone ids (session info) to the JS SDK popup,
  so this flow doesn't use a redirect the way Connect Facebook does.
  - The panel loads `connect.facebook.net/en_US/sdk.js` only after the button is pressed.
  - The panel's domains (app.mintapp.site, app.mintapp.dev, localhost for testing) go into the app's *Allowed domains
    for the JavaScript SDK*.
  - When the session info is missing, the backend finds the WABAs from `debug_token` granular_scopes
    (`whatsapp_business_management`).
- **W3: Permissions.** `whatsapp_business_management` and `whatsapp_business_messaging` (plus `business_management`)
  need Advanced Access through App Review, the same as the Page permissions (MB-08). Until review passes, only people
  with a role on the app can connect.
- **W4: WhatsAppConnection.** A new collection that isn't tenant-scoped (the webhook finds the project first).
  - Fields: `phoneNumberId` (unique), `wabaId`, `number` (display), `name` (verified name), `quality`, `organization`,
    `project`, sealed `token` + `tokenLast4`, `connectedBy`, `fbUserId`, `on`, `status`
    (`active` / `token_invalid`), `lastEventAt`, `lastError`, `lastErrorAt`.
  - **One number belongs to one project.** Connecting it somewhere else asks to move it (409 `wa_taken`).
- **W5: The PIN.** Cloud API registration needs a 6-digit two-step verification PIN. The person types one in the panel.
  If the number already has a PIN, it must be that one. Mint doesn't keep it.
- **W6: The bot's brain doesn't change.** Conversations land in chat-conversations with channel `whatsapp` (the select
  already has it).
  - The externalId is the person's WhatsApp id (their number without +).
  - The name comes from `contacts[].profile.name`, and the phone is saved on the conversation.
  - Non-text messages become "[sent an image]" and similar.
  - Button and list replies use their titles.
- **W7: Read and typing.** On each message, Mint marks it read and shows the typing indicator (one call:
  `status: read` + `typing_indicator`). The indicator goes off when the answer is sent, or after 25 seconds.
- **W8: The team writing.** With WhatsApp Business app *coexistence*, Meta sends the team's own messages as
  `smb_message_echoes`. Those go to staffMessage(), so the bot pauses in that chat as it does on Messenger.
- **W9: The 24-hour window.** The bot always answers a fresh message, so it is always inside the window.
  - A failed `statuses[]` entry (e.g. 131047 re-engagement, 131026 undeliverable) is saved as the connection's
    lastError.
  - Templates and messages the business starts aren't part of this plan (later, WA-09).
- **W10: Token health.** The Embedded Signup business token doesn't expire.
  - Graph 190 while answering marks the connection `token_invalid` and notifies the project once (the same markDead
    pattern).
  - The daily sweep checks the WhatsApp tokens too.
  - The deauthorize and data-deletion callbacks also cover WhatsApp connections, by fbUserId.
- **W11: Own app stays possible** ("Use my own WhatsApp app"). The panel takes the App ID, App secret, a permanent
  System User token, the Phone number ID and the WABA ID.
  - Mint checks each one with Graph, subscribes the app to the WABA, and gives the Callback URL
    `https://api.mintapp.cloud/public/whatsapp/<project id>` with a verify token.
  - The fields live on ChatbotSettings as `wa*`.
  - A number is connected one way only: Mint's app or the project's own.
- **W12: Pricing is Meta's and the business's.** Replies inside the 24-hour customer service window are free on Cloud
  API, and Meta bills the WABA's own payment method for anything else. Mint never pays. The panel says so.

## What Meta needs (the user, outside the code)

1. In Mint Social: **WhatsApp → Configuration**, the webhook `https://api.mintapp.cloud/public/meta` with
   META_VERIFY_TOKEN, subscribed to the field `messages` (and `smb_message_echoes` for coexistence).
2. **Facebook Login for Business → Configurations → Create**, type **WhatsApp Embedded Signup**, with the permissions
   whatsapp_business_management, whatsapp_business_messaging and business_management. Its id goes in
   `META_WA_CONFIG_ID` (backend .env and Heroku).
3. **Facebook Login → Settings:** add the panel domains to *Allowed domains for the JavaScript SDK*.
4. **App Review** (with MB-08): a screencast of Connect WhatsApp, a message, and the answer.
5. Mint Social must stay a Tech Provider: the business is verified, and the app is in the thinkcrypt.io portfolio
   (done).

## Work orders

| WO | What | Status |
| --- | --- | --- |
| WA-00 | Meta side (the user): the webhook on WhatsApp → Configuration; the Embedded Signup configuration → `META_WA_CONFIG_ID`; JS SDK domains; testers | planned |
| WA-01 | `WhatsAppConnection` + `WhatsAppPending` models; `chatbot/whatsapp.ts` engine: events from a webhook body, text from each message type, read + typing, send in 4096-character pieces, echoes → staffMessage, failed statuses → lastError | done 2026-12-09 |
| WA-02 | Mint app: `/public/meta` routes `whatsapp_business_account` entries by phone_number_id; 190 → markDead (notify once); the sweep, deauthorize and data deletion cover WhatsApp | done 2026-12-09 |
| WA-03 | Tenant API under `/chatbot/whatsapp`: `GET connect` (app id, config id, ready), `POST signup`, `GET pending/:id`, `POST numbers` (subscribe WABA, register with PIN, 409 `wa_taken`/move), `GET numbers`, `PATCH numbers/:id { on }`, `DELETE numbers/:id` | done 2026-12-09 |
| WA-04 | Own app: `PUT /chatbot/whatsapp` (App ID + secret checked together, token checked against the phone number, WABA subscribed), `POST /chatbot/whatsapp/verify-token`; `GET/POST /public/whatsapp/:project` | done 2026-12-09 |
| WA-05 | mint-tenant Social bot: tabs **Facebook & Instagram** / **WhatsApp**; Connect WhatsApp (SDK popup → pick number + PIN), connected numbers (status, last message, error, switch, disconnect); "Use my own WhatsApp app" with steps 1–5, Callback URL, verify token and keys; "Before you start" box (number rules, 24 h window, pricing, display name) | done 2026-12-09 |
| WA-06 | mint-docs guide: Social bot → WhatsApp (#social-bot-whatsapp, -before, -connect, -own, -app, -number, -token, -webhook, -keys, -live) | done 2026-12-09 |
| WA-07 | Smoke test `scripts/smoke/social-whatsapp.mjs`: signed fake webhooks for both modes, routing, wrong signature, unknown number, duplicate message, echo, failed status, own-app verify | done 2026-12-09 |
| WA-08 | Real end-to-end with a test number (Meta's free test number on Mint Social works for the own-app path), after WA-00 and the backend deploy | planned |
| WA-09 | Later: staff replies from Mint's conversation page sent to WhatsApp (inside 24 h); template messages after 24 h; media replies; voice notes through the voice agent's hearing | later |
| WA-10 | Website mention (mint-website, Commerce OS) once WA-08 passes | planned |
