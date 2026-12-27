# Social connect: one Mint Meta app for every project

Today each project's social bot needs **its own Meta app**. The team has to create a developer app, add Messenger, make a
Page token and paste in the App ID, the App secret and the token (docs/chatbot, Social bot tab). Few tenants can do
that.

This plan adds **one Meta app owned by Mint**. A tenant opens **AI → Social bot** in mint-tenant, presses **Connect
Facebook**, signs in with Facebook, ticks their Page (and the Page's Instagram account), and the bot answers. It uses the
same reply() as the website chat, so it answers from what the project knows: the instructions, the knowledge articles
and the model records the team picked (docs/chatbot D5).

The current way (their own Meta app) stays as **Advanced**, for teams that want their own app name on the messages.

## How it works

```
Tenant in mint-tenant ── Connect Facebook ──▶ Facebook Login for Business (Mint's app, config_id)
        ◀── code ──────────────────────────────┘
backend: code → user token → long-lived user token → me/accounts (Pages + their Instagram)
        tenant picks Page(s) → Page token (doesn't expire) sealed in SocialConnection
        POST /<page>/subscribed_apps (messages, message_echoes, …) → Page now sends to Mint

Person writes on Messenger / Instagram
        ──▶ Meta ──▶ POST /public/meta            (ONE webhook, signed with Mint's app secret)
                    entry.id = Page id / IG id ──▶ SocialConnection ──▶ project
                    runInScope(project) → reply() (project's AI + knowledge) → Graph me/messages with that Page's token
```

## Decisions (proposed; open ones are marked)

- **D1: One Mint app.** It is a Business-type app in the verified Thinkcrypt business portfolio (thinkcrypt.io,
  286538103506990). It has the *Engage with customers on Messenger* use case plus Instagram messaging. Its secret lives
  in the server env: `META_APP_ID`, `META_APP_SECRET`, `META_LOGIN_CONFIG_ID`, `META_VERIFY_TOKEN`.
  **Decided 2026-12-01:** the app is **ThinkWApp** (App ID `2895710427230823`), the user's choice.
  - It is already in the thinkcrypt.io portfolio and passes business verification.
  - It already has WhatsApp Business messaging, which leaves room for a WhatsApp channel later.
  - Its display name is now **Mint Social**, which people see in the login dialog.
  - Use cases can't be added through the Meta MCP from Claude Code: every change there comes back "declined". The Messenger use case was
    added through `claude` in a terminal; the rest of the setup was done in the dashboard (MB-00).
- **D2: Facebook Login for Business with a configuration** (config_id). The login asks for exactly the permissions
  below. It uses the redirect flow: the panel opens `facebook.com/dialog/oauth?...&config_id=...&state=<signed project +
  user>`, and Meta returns to `https://api.mintapp.cloud/tenant/api/meta/callback`. That way the code is exchanged on
  the server and the panel never holds a Facebook token.
- **D3: Permissions:**
  - `pages_show_list`
  - `pages_manage_metadata` (to subscribe the Page)
  - `pages_messaging`
  - `business_management` (to see Pages in a business portfolio)
  - `instagram_basic` and `instagram_manage_messages`
  - optionally `pages_read_engagement` (the Page name and picture)

  All of these need **Advanced Access** through App Review before tenants outside the app's roles can use them.
- **D4: SocialConnection**, a new collection that isn't tenant-scoped (the webhook has to find the project before any
  scope exists). Each record holds:
  - `pageId` (unique), `pageName`, `pagePicture`
  - `igId`, `igUsername`
  - `organization`, `project`
  - `pageToken` (sealed) and `tokenLast4`
  - `connectedBy` (user), `connectedAt`
  - `messenger` / `instagram` on/off
  - `status` (`active` / `token_invalid` / `disconnected`)
  - `lastEventAt`, `lastError`, `lastErrorAt`

  **One Page belongs to one project.** Connecting it to a second project asks to move it.
- **D5: One webhook.** `GET/POST /public/meta` (no project id) is verified with `META_VERIFY_TOKEN` and signed with
  `META_APP_SECRET`. Each `entry` is routed by its id: the Page id for `object: page`, the IG account id for
  `object: instagram`.
  - The old `/public/meta/:project` keeps working for Advanced (own app) projects.
  - The engine (`handleEvent`, `send`, `typing`, `pieces`) is shared. Only where the token and the app id come from
    differs.
- **D6: The bot's brain doesn't change.** It is the same reply(), the project's own AI key or Mint AI, the knowledge and
  model sources, save_lead, handover and the staff pause. Nothing new to learn for the tenant. Chats land in
  chat-conversations with channel `messenger` / `instagram` as today.
- **D12: Disconnecting can delete the chats** (MB-11). It asks each time and keeps them unless ticked. Both privacy policies
  (mintapp.shop/privacy, hades.tcrypt.site/privacy-policy) say so: change them with it.
- **D7: Locked like the chatbot.** Connect works only when `chatbotEnabled` is on and an AI is set. Otherwise the
  button explains what is missing.
- **D8: Token health.** Page tokens made from a long-lived user token don't expire. They break when the person loses
  their Page role, changes their password or removes the app.
  - A Graph error 190 or a deauthorize callback marks the connection `token_invalid`.
  - The tenant sees a "Reconnect" banner, and the project gets a notification.
  - A daily `debug_token` sweep catches silent breaks.
- **D9: Meta's required endpoints** on the Mint app:
  - **Deauthorize callback** `/public/meta/deauthorize`: signed_request, which disconnects the user's Pages.
  - **Data deletion callback** `/public/meta/data-deletion`: deletes the user's connections and returns a status URL
    and confirmation code.
  - Privacy policy and terms on mintapp.shop.
- **D10: Messaging rules.**
  - The bot replies only inside Meta's 24-hour window (it always answers a fresh message, so it is always in the
    window).
  - A staff answer after 24 h needs the `HUMAN_AGENT` tag (7 days), which is its own App Review feature (later, MB-09).
  - No promotional pushes from the bot.
- **D11: Advanced (own app) stays**, under a "Use my own Meta app" switch. A project uses either Mint's app or its own,
  never both on the same Page.

## What Meta needs before tenants can use it (outside the code)

1. **Create or choose the app** (D1) in the Thinkcrypt business portfolio, add the Messenger use case and the Instagram
   messaging permissions, and create the Facebook Login for Business configuration.
2. **App settings:**
   - privacy policy URL
   - terms URL
   - data deletion callback
   - deauthorize callback
   - app icon
   - category
   - the webhook `https://api.mintapp.cloud/public/meta` for Page and Instagram (fields `messages` and
     `message_echoes`, plus `messaging_postbacks` later)
3. **App Review** for the D3 permissions, which takes about 1–3 weeks. It needs:
   - a screencast of the whole flow (Connect Facebook → pick Page → message the Page → bot answers → reply visible in
     Mint)
   - a test Page and a test login for the reviewer
   - the Data Use Checkup
   - the API test calls Meta counts (each permission must be used successfully at least once from the app)
4. **Go Live** (switch the app from development to live).

Until review passes, only people with a role on the app (admin, developer, tester) can connect, which is enough to
build and record the screencast.

## Where the code is (MB-01…04)

- `library/models/tenancy/socialConnection.model.ts`: `SocialConnection` and `SocialConnectPending`.
- `library/functions/chatbot/graph.ts`: Graph calls shared by both modes.
- `library/functions/chatbot/socialConnect.ts`: state, connect URL, callback, pick/connect/disconnect, webhook lookup.
- `routes-tenant/metaConnect.router.ts`: `GET /tenant/api/meta/callback`.
- `routes-tenant/chatbot.router.ts`: `/tenant/api/p/:projectId/chatbot/meta/{connect-url,pending/:id,pages,pages/:pageId}`.
- `routes-public/meta.ts`: `GET/POST /public/meta` (Mint's app) and `/public/meta/:project` (own app).

### WhatsApp (WA-01…07, plan [WHATSAPP.md](WHATSAPP.md))

- `library/models/tenancy/whatsappConnection.model.ts`: `WhatsAppConnection` and `WhatsAppPending`.
- `library/functions/chatbot/whatsapp.ts`: webhook events, message text, read + typing, send, echoes and statuses.
- `library/functions/chatbot/whatsappConnect.ts`: Embedded Signup (code → token → WABA + numbers), register with PIN, subscribe, disconnect.
- `routes-tenant/chatbot.router.ts`: `/tenant/api/p/:projectId/chatbot/whatsapp/{connect,signup,pending/:id,numbers,numbers/:id,verify-token}` and `PUT /chatbot/whatsapp` (own app).
- `routes-public/meta.ts` routes `whatsapp_business_account` entries (Mint's app); `routes-public/whatsapp.ts` is `GET/POST /public/whatsapp/:project` (own app).

Work orders: [WORK_ORDERS.md](WORK_ORDERS.md), WhatsApp: [WHATSAPP.md](WHATSAPP.md).
