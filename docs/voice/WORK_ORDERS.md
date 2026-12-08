# Voice agent — work orders

Plan: [README.md](README.md). Repos: `backend` (branch v3 → remote `mint`), `mint-tenant` (main = deploy),
`mint-docs` (main). Commit and push each WO when it's done, staging only its own files; never commit `.env`. The backend
deploy to Heroku is manual (the user) — say "backend not deployed" in the Status.

| WO | What | Status |
| --- | --- | --- |
| VA-00 | Check every provider in the README table against its current docs (endpoint, auth header, model ids, WAV 16 kHz accepted, voices list, key page URL, the steps to get a key). Fix the table; note anything dropped (e.g. Cartesia hearing) | **done 2026-12-08** — corrections in README "Provider facts (VA-00)"; nothing dropped; backend not deployed |
| VA-01 | `ChatbotSettings.voice` + `voiceKeys` (sealed, `select:false`); `VOICE_PROVIDERS` / `VOICE_CAN`; `ready(s)`; voice view in `GET /chatbot`; `PUT /chatbot/voice`; `POST`/`DELETE /chatbot/voice/keys/:provider` (test → seal → auto-pick + auto-on); `GET /chatbot/voice/voices/:provider` | **done 2026-12-08** — model `voice`/`voiceKeys`, `voiceView` in `GET /chatbot` (`voice` next to `settings`), routes in `routes-tenant/chatbot.router.ts`; API smoke `e-mint/scripts/smoke/chatbot-voice-api.mjs` (19 checks, real router + local Mongo + stand-in providers); backend not deployed |
| VA-02 | Adapters in `library/functions/chatbot/voice/` for OpenAI, ElevenLabs, Deepgram, Groq, Google, Azure, Cartesia, AssemblyAI: `test`, `transcribe`, `speak`, `voices`; plain error sentences; 15 s timeouts; `VOICE_BASE_<PROVIDER>` overrides. Smoke `scripts/smoke/chatbot-voice.mjs` against a stand-in server (outside `backend/` per the testing rule) + optional real-key run via env | **done 2026-12-08** — `voice/{shared,adapters,index}.ts`; smoke at `e-mint/scripts/smoke/chatbot-voice.mjs` (47 checks, stand-in server, optional `VOICE_REAL_<PROVIDER>=key[:region]`); Google key sent as `x-goog-api-key` header; backend not deployed |
| VA-03 | Public: hello / `chat:hello` carry `voice`; `POST /chatbot/talk` (WAV ≤ 2 MB → heard → reply, `via:'voice'`); `GET /chatbot/speak/:messageId` (own thread, bot messages only); `/speak` limiter; daily voice seconds (`ChatbotVoiceUsage`); 409 `voice_off`. Panel helpers `POST /chatbot/voice/preview` and `/chatbot/voice/hear` | planned |
| VA-04 | `chat.js`: mic only when voice is on; WAV recorder (AudioWorklet + fallback, 16 kHz mono, VAD, 60 s cap, level-driven orb); server hearing + server speaking; browser paths kept for `browser`; works in Firefox. Check in headless Chrome and Firefox against the stand-in, desktop + 375 px | planned |
| VA-05 | mint-tenant Voice tab: switch, provider cards (steps, Get a key ↗, key + region, Test & save, status, Remove), Hearing / Speaking pickers, voice list + Play a sample, language, daily minutes, guide links per card | planned |
| VA-06 | mint-tenant demo chat: talk to the bot with the mic and hear it, through the panel helpers | planned |
| VA-07 | mint-docs guide `/chatbot-voice` (one section per provider with the same steps + links), link from the chatbot guide; mention on the Hades site and the Mint marketing site; update docs/chatbot WORK_ORDERS (pointer) and this file | planned |
| VA-08 | Messenger / Instagram voice notes: an audio attachment is transcribed with the Hearing provider and answered (text; optional voice-note reply) | later |
| VA-09 | Live calls: speech-to-speech (OpenAI Realtime over WebRTC with an ephemeral token, ElevenLabs agents) — needs its own decision (bypasses the project's chat AI) | later |

Deploy order: backend (VA-01…03) → `chat.js` ships with the backend (VA-04) → mint-tenant (VA-05/06). Until the
backend is deployed the Voice tab shows "Voice isn't available yet" on a 404, like the social bot did.
