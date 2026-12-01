# Social connect: work orders

Plan: [README.md](README.md). Each work order is committed on its own (backend v3, mint-tenant main, mint-docs main).

| WO | What | Status |
| --- | --- | --- |
| MB-00 | **Meta setup:** the app is ThinkWApp 2895710427230823, renamed **Mint Social** (thinkcrypt.io portfolio, business verified, privacy and terms URLs set, icon, category "Messenger bots for business", domains mintapp.cloud and mintapp.shop). Messenger use case added through `claude` in a terminal: the desktop app auto-declines Meta MCP approvals. Through Chrome: instagram_basic, instagram_manage_messages, pages_read_engagement and Business Asset User Profile Access are "Ready for testing". Facebook Login for Business: redirect URI `https://api.mintapp.cloud/tenant/api/meta/callback`, deauthorize `/public/meta/deauthorize`, data deletion `/public/meta/data-deletion`; configuration **Mint Social bot** `995677573162782` (user access token, 7 permissions). backend .env has META_APP_ID, META_APP_SECRET, META_LOGIN_CONFIG_ID and META_VERIFY_TOKEN; Heroku still needs them. Left: testers (only the admin so far); the webhook after MB-04 is deployed | done 2026-12-01 (except Heroku env and webhook) |
| MB-01 | `SocialConnection` model (D4, unscoped, unique `pageId`, index `igId`, sealed `pageToken`); move the Graph helpers out of `chatbot/meta.ts` into `chatbot/graph.ts` so both modes share them | planned |
| MB-02 | Login flow: `GET /tenant/api/p/:projectId/meta/connect-url` (signed `state` holding project, user and expiry); `GET /tenant/api/meta/callback` (code → user token → long-lived token → `me/accounts?fields=id,name,picture,access_token,instagram_business_account{id,username}`; pending choice kept 15 min, then redirect back to the panel) | planned |
| MB-03 | Pick and connect: `GET …/meta/pending` (Pages to choose from) and `POST …/meta/pages` (save the chosen Pages; refuse a Page already in another project unless `move: true`; `subscribed_apps` for messages and message_echoes; for Instagram, subscribe the IG account too). `DELETE …/meta/pages/:pageId` unsubscribes and forgets it. Each refusal tells the tenant what to do | planned |
| MB-04 | One webhook `GET/POST /public/meta`: verify token; signature check with `META_APP_SECRET` on rawBody; route each entry by Page id or IG id to its project; `runInScope` → shared `handleEvent` (echo check against `META_APP_ID`); `lastEventAt`/`lastError` on the connection. `/public/meta/:project` stays for own-app projects | planned |
| MB-05 | Token health (D8): Graph 190/102 → `token_invalid` plus a project notification; `/public/meta/deauthorize` and `/public/meta/data-deletion` (signed_request, with a status page `/public/meta/deletion/:code`); a daily `debug_token` sweep | planned |
| MB-06 | mint-tenant **Social bot** page: **Connect Facebook** (opens connect-url), Page picker after the return, connected Pages list (picture, name, @instagram, Messenger/Instagram switches, last message, last error, Disconnect, Reconnect banner), "Send a test message" hint, locked states (D7); the old fields move under **Use my own Meta app** | planned |
| MB-07 | Smoke test `smoke/social-connect.mjs`: signed fake webhook calls for page and instagram objects, routing to the right project, wrong signature 401, unknown Page ignored, echo ignored, staff echo, Page moved between projects, deauthorize. Then a real end-to-end on a test Page with a tester account | planned |
| MB-08 | **App Review (the user):** screencast of MB-06 → message → answer; reviewer instructions and a test login; Data Use Checkup; submit the D3 permissions for Advanced Access; Go Live | planned |
| MB-09 | Later: `HUMAN_AGENT` tag for staff replies after 24 h; ice breakers or persistent menu set from the panel; replies to Page and Instagram comments (`feed` / `comments` webhook, `pages_manage_engagement`) | later |
| MB-10 | Guide in mint-docs (Social bot: Connect Facebook), website feature mention on mint-website and the Commerce OS site | planned |

## Order

MB-00 (Meta side) and MB-01…07 (code) can run side by side. MB-08 needs MB-06 deployed (backend on Heroku, mint-tenant
on Vercel), because the reviewer uses the live panel. MB-10 comes after MB-08 passes.
