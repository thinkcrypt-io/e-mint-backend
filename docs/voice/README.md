# Voice agent — talk to the chatbot with the project's own speech key

Plan written 2026-12-08. Work orders in [WORK_ORDERS.md](WORK_ORDERS.md). Builds on the chatbot (docs/chatbot) and
`chat.js` (CB-08); the bot's name and persona come from `library/functions/chatbot/persona.ts`.

## What the owner gets

On the tenant panel, Chatbot → **Voice** (a fifth tab next to AI & key / Behaviour / Knowledge / Install):

1. **"Let visitors talk to {name}"** — one switch. It stays greyed out until a speech provider is ready: a key added
   and passing its test (or the free browser option picked on purpose).
2. **Providers** — one card per speech service (table below). Each card shows what it does (Hears / Speaks / both),
   numbered steps to get a key, a **Get a key ↗** button that opens the provider's key page in a new tab, the key field
   (plus Region for Azure), **Test & save**, and a status chip: *Not added* / *Working* / *Key refused: …*. A working key
   shows only its last 4 characters and a **Remove** button.
3. **Hearing** (speech → text): which provider listens to visitors. Only providers with a working key, plus
   *Browser (free — Chrome, Edge, Safari; not Firefox)*.
4. **Speaking** (text → speech): which provider speaks the replies, its **voice** (list read from the provider), a
   **Play a sample** button, and *Browser (free)*.
5. **Visitors speak**: the language (Auto, English, Bangla, Hindi, Arabic, …) — passed to the provider where it takes one.
6. **Daily voice limit**: minutes a day across all visitors (heard + spoken), default 60. Past it the chat goes on in
   text and the mic hides until tomorrow — a brake on the owner's speech bill, like `dailyLimit` for replies.
7. A guide link (mint-docs `/chatbot-voice`) on the tab and an `#anchor` on each card, per the "doc links on every
   step" rule.

When a key passes its test and nothing is picked yet, Mint picks it for Hearing and/or Speaking (whatever it can do)
and turns the switch on — "add a key and the voice agent is live" (the user's ask). The owner can still turn it off.

On the website, `chat.js` shows the mic only when voice is on. Voice then works in **every** browser (Firefox
included), because recording and recognition no longer depend on the Web Speech API: the widget records audio and the
server sends it to the provider.

## Decisions

| # | Decision |
| --- | --- |
| D1 | **No working key → no voice.** The mic is hidden unless the owner turned voice on. *Browser (free)* is an explicit choice for Hearing/Speaking that needs no key (Chrome/Edge/Safari only). This changes today's `chat.js`, which shows browser voice to everyone: after VA-04 sites show no mic until their owner turns voice on. Flip this by making `voice.on` default true with both providers `browser` if the user wants the old behaviour. |
| D2 | Hearing and Speaking may use different providers (Deepgram hears, ElevenLabs speaks). One key per provider, stored once, used by both roles. |
| D3 | Keys are the project's own (BYOK, as the chat AI key). Sealed with `lib/crypto/secret.ts` (`seal` / `open` / `last4`), `select: false`, never read back; the panel sees the last 4. Every key is tested on save with the cheapest call the provider has (table). A key that fails is not saved. |
| D4 | **`chat.js` records WAV, 16 kHz, mono, 16-bit PCM** (AudioWorklet, ScriptProcessor fallback) — every provider below accepts it, so the server never transcodes (no ffmpeg on Heroku). ~32 KB/s: cap 60 s / 2 MB a clip. Stop on 1.2 s of silence (simple energy VAD), tap to stop, 60 s hard stop. |
| D5 | **`/speak` speaks only the bot's own messages**, by message id, in the caller's own thread (visitor id) — never free text. Otherwise the endpoint would be a free TTS proxy on the owner's key. |
| D6 | Daily voice limit (item 6 of "What the owner gets") counted in seconds per project per UTC day: heard = clip length, spoken = characters ÷ 15. Kept in memory + a small `ChatbotVoiceUsage` doc (project, day, seconds) so restarts don't reset it. |
| D7 | No audio is stored. What the visitor said is saved as their message (with `via: 'voice'`); the spoken reply is the same text as the written one. |
| D8 | Rate limits: `/talk` shares `chatLimit` (20 / 10 min per visitor IP); `/speak` its own (40 / 10 min). Same `chatOriginOk` domain check and project key as `/chatbot/chat`. |
| D9 | Live speech-to-speech calls (OpenAI Realtime, ElevenLabs agents) are a later phase (VA-09): they bypass the project's own chat AI and knowledge, so they need their own decision. Phase 1 is *listen → the project's own bot answers → speak*. |

## Providers

The first draft of this table was from memory; **VA-00 (2026-12-08) checked it against the providers' docs** — the
corrections are in *Provider facts (VA-00)* below and win over any cell here that disagrees.

| Provider | Hears | Speaks | Key page | Steps to show the owner | Test call | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| OpenAI | ✓ `gpt-4o-mini-transcribe` (or `gpt-4o-transcribe`, `whisper-1`): `POST https://api.openai.com/v1/audio/transcriptions` multipart `file`, `model`, `language` | ✓ `gpt-4o-mini-tts` / `tts-1`: `POST /v1/audio/speech` `{model, voice, input, response_format:'mp3'}`; voices fixed list (alloy, ash, ballad, coral, echo, fable, nova, onyx, sage, shimmer, verse) | https://platform.openai.com/api-keys | Sign in → API keys → Create new secret key → copy (shown once). Add billing credit under Settings → Billing. | `GET /v1/models` | Same key as the chat AI if the project uses OpenAI: offer "Use the chat key" when provider is openai. |
| ElevenLabs | ✓ Scribe: `POST https://api.elevenlabs.io/v1/speech-to-text` multipart `file`, `model_id:'scribe_v1'` | ✓ `POST /v1/text-to-speech/{voice_id}?output_format=mp3_44100_128` `{text, model_id:'eleven_flash_v2_5'}`; voices `GET /v1/voices` | https://elevenlabs.io/app/settings/api-keys | Sign in → Profile → API keys → Create API key → give it Text to Speech, Speech to Text and Voices (read) → copy. | `GET /v1/user` (or `/v1/voices`) | Header `xi-api-key`. Best-sounding voices. |
| Deepgram | ✓ `POST https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&language=…` raw body `audio/wav` | ✓ Aura: `POST /v1/speak?model=aura-2-thalia-en` `{text}` → audio | https://console.deepgram.com (API Keys) | Sign up (free credit) → project → API Keys → Create a New API Key (Member) → copy. | `GET /v1/projects` | Header `Authorization: Token <key>`. Fastest hearing. |
| Groq | ✓ `POST https://api.groq.com/openai/v1/audio/transcriptions` model `whisper-large-v3-turbo` (OpenAI-shaped) | — | https://console.groq.com/keys | Sign in → API Keys → Create API Key → copy. | `GET /openai/v1/models` | Cheap, fast Whisper; hears only. |
| Google Cloud | ✓ `POST https://speech.googleapis.com/v1/speech:recognize?key=…` `{config:{encoding:'LINEAR16', sampleRateHertz:16000, languageCode}, audio:{content:<base64>}}` | ✓ `POST https://texttospeech.googleapis.com/v1/text:synthesize?key=…` `{input:{text}, voice:{languageCode, name}, audioConfig:{audioEncoding:'MP3'}}`; voices `GET /v1/voices?key=…` | https://console.cloud.google.com/apis/credentials | Pick or create a project → enable **Cloud Speech-to-Text API** and **Cloud Text-to-Speech API** (APIs & Services → Library) → Credentials → Create credentials → API key → restrict it to those two APIs → copy. Billing must be on. | `GET https://texttospeech.googleapis.com/v1/voices?key=…` | Strong Bangla (bn-BD / bn-IN). Key in the query string: never log the URL. |
| Azure AI Speech | ✓ `POST https://{region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=…` body `audio/wav; codecs=audio/pcm; samplerate=16000` | ✓ `POST https://{region}.tts.speech.microsoft.com/cognitiveservices/v1` SSML, `X-Microsoft-OutputFormat: audio-24khz-48kbitrate-mono-mp3`; voices `GET …/cognitiveservices/voices/list` | https://portal.azure.com (create a **Speech** resource → Keys and Endpoint) | Azure portal → Create a resource → "Speech" → pick region + free F0 tier → open it → Keys and Endpoint → copy KEY 1 **and** the Location/Region (e.g. `eastus`). | `GET …/voices/list` | Needs a region field. Bangla neural voices (bn-BD-NabanitaNeural, bn-BD-PradeepNeural). Header `Ocp-Apim-Subscription-Key`. |
| Cartesia | (✓ `ink-whisper` — check in VA-00; ship speak-only if unsure) | ✓ `POST https://api.cartesia.ai/tts/bytes` `{model_id:'sonic-2', transcript, voice:{mode:'id', id}, output_format:{container:'mp3', sample_rate:44100, bit_rate:128000}}`; voices `GET /voices` | https://play.cartesia.ai/keys | Sign in → API Keys → New → copy. | `GET /voices` | Headers `X-API-Key`, `Cartesia-Version`. Very low latency. |
| AssemblyAI | ✓ upload `POST https://api.assemblyai.com/v2/upload` → `POST /v2/transcript` → poll `GET /v2/transcript/{id}` (≤ 15 s) | — | https://www.assemblyai.com/app/api-keys | Sign in → API Keys → copy the key. | `GET /v2/transcript?limit=1` | Slower (async); label it "accurate, a little slower". |
| Browser (free) | ✓ Web Speech API in the visitor's browser | ✓ `speechSynthesis` | — | No key. Chrome, Edge and Safari; not Firefox. Voice quality depends on the visitor's device. | — | Today's behaviour (CB voice in chat.js). |

The panel's card text (steps, links) lives in **one list** in mint-tenant (`src/app/chatbot/_components/voiceProviders.ts`)
and the backend's adapters in one folder; the mint-docs guide copies the same steps.

### Provider facts (VA-00, checked 2026-12-08 against the official docs)

Anything marked *unverified* was not on a page we could read; adapters keep every model id in one table and the
smoke test never relies on them.

- **OpenAI** — STT `POST /v1/audio/transcriptions` (multipart, WAV ok, 25 MB). Current model `gpt-transcribe`
  (takes `languages[]`, not `language`); `gpt-4o-mini-transcribe`, `gpt-4o-transcribe`, `whisper-1` are deprecated, shut
  down 2027-02-26 (those still take `language`). TTS `POST /v1/audio/speech`, `gpt-4o-mini-tts` (also `tts-1`), both
  deprecated 2027-01-06 in favour of Realtime (not usable here); 4096 chars max; voices now also `marin`, `cedar`
  (recommended); `response_format` mp3. Key page `https://platform.openai.com/api-keys` ✓.
- **ElevenLabs** — STT `POST /v1/speech-to-text`, model **`scribe_v2`** (not `scribe_v1`), `language_code` optional.
  TTS `POST /v1/text-to-speech/{voice}?output_format=mp3_44100_128`, default model `eleven_multilingual_v2`
  (`eleven_flash_v2_5` *unverified* — we default to the documented one). Voices **`GET /v2/voices`** (paged,
  `page_size` ≤ 100, `has_more`). Key test `GET /v1/models`. Header `xi-api-key`. Key page
  `https://elevenlabs.io/app/settings/api-keys` and per-key permissions *unverified* (kept from memory).
- **Deepgram** — `POST /v1/listen?model=nova-3&smart_format=true`, `Content-Type: audio/wav`, `Authorization: Token`.
  Language auto = `detect_language=true` (*unverified*). TTS `POST /v1/speak?model=aura-2-thalia-en`, 2000 chars max,
  mp3 default. **No voices endpoint** — the voice list is a static list in the adapter (English Aura-2). Key test
  `GET /v1/projects` ✓. Key page **`https://console.deepgram.com/signup?jump=keys`** (corrected); $200 free credit.
- **Groq** — `POST /openai/v1/audio/transcriptions`, `whisper-large-v3-turbo` / `whisper-large-v3`, WAV ok, 25 MB,
  `language` ISO-639-1 ✓. Key page `https://console.groq.com/keys` ✓.
- **Google Cloud** — endpoints unchanged (`speech.googleapis.com/v1/speech:recognize`,
  `texttospeech.googleapis.com/v1/text:synthesize`, `/v1/voices?languageCode=`). Keys still work; Google prefers the
  **`x-goog-api-key` header** over `?key=` (URLs leak) — adapters use the header. The console *requires* an API
  restriction when creating a key. Docs moved to `docs.cloud.google.com`. Bangla codes `bn-BD` / `bn-IN` and the
  60 s sync limit *unverified*.
- **Azure AI Speech** — TTS `POST https://{region}.tts.speech.microsoft.com/cognitiveservices/v1` SSML ✓ (key header
  accepted). Short-audio STT: docs now show the resource host `…cognitiveservices.azure.com/stt/speech/recognition/…`;
  the regional `{region}.stt.speech.microsoft.com/speech/recognition/…` form is the long-standing one and is kept
  (*not re-verified*); `language` is **required** (no auto — we send `en-US` / the chosen one), ≤ 60 s, WAV PCM 16 kHz.
  Voices list `GET {region}.tts.speech.microsoft.com/cognitiveservices/voices/list`. Bangla voice names *unverified*.
- **Cartesia** — hearing **is** available: `POST https://api.cartesia.ai/stt` multipart `file`, `model=ink-whisper`,
  `language` (default `en`; omit and non-English may be translated to English, so we always send one). WAV ok. Auth is
  **`Authorization: Bearer`** (not `X-API-Key`), header `Cartesia-Version: 2026-08-14`. TTS model now **`sonic-3.6`**
  (`sonic-2` *unverified*). Voices `GET /voices`; key test `GET /voices?limit=1`. Key page `https://play.cartesia.ai/keys` ✓.
- **AssemblyAI** — upload is a **raw octet-stream** body (not multipart) → `{upload_url}`; `POST /v2/transcript`
  `{audio_url, language_code | language_detection}`; the default `speech_models` is fine, we omit it (`speech_model`
  is deprecated); poll `GET /v2/transcript/{id}`; header `authorization: <key>` with no `Bearer`. Key test
  `GET /v2/transcript?limit=1` and key page `https://www.assemblyai.com/dashboard` (*unverified*).

Dropped: nothing. Cartesia hearing stays (verified). Deepgram voices become a static list; Azure has no auto language.

## Shape

### Data (`ChatbotSettings`)

```ts
voice: {
  on: Boolean (false),
  hear: { provider: String ('' | 'browser' | one of VOICE_PROVIDERS), model: String, language: String ('auto') },
  speak: { provider: String, model: String, voice: String, voiceName: String },
  dailyMinutes: Number (60, 1…1440),
},
/** Per provider: sealed key, last 4, Azure region, last test. select:false; the panel sees a view without `key`. */
voiceKeys: Mixed, select:false   // { openai: { key, last4, region?, ok, checkedAt, error } , … }
```

`VOICE_PROVIDERS = ['openai','elevenlabs','deepgram','groq','google','azure','cartesia','assemblyai']` and a
`VOICE_CAN = { openai:{hear:true,speak:true}, … }` table, exported from `library/functions/chatbot/voice/index.ts`.

`ready(s)` = `s.voice.on` and hear is `browser` or has an ok key, and speak is `browser` or has an ok key. Only then does
the public hello say voice is on.

### Backend

- `library/functions/chatbot/voice/` — one adapter per provider with the same shape:
  `test(key, region?)`, `transcribe({key, region, wav, language, model}) → text`,
  `speak({key, region, text, voice, model}) → { mime, audio: Buffer }`, `voices({key, region}) → [{id, name, lang}]`.
  `index.ts` picks the adapter, maps provider errors to `AiError`-style plain sentences ("ElevenLabs refused the key",
  "Google: the Text-to-Speech API isn't enabled on this key's project"), 15 s timeouts, and never logs keys or audio.
  Each adapter reads its base URL from an env override (`VOICE_BASE_<PROVIDER>`) so the smoke test can point it at a
  stand-in server.
- Tenant (`routes-tenant/chatbot.router.ts`, same `unlocked(req)` guard):
  - `GET /chatbot` — `settings.voice` + `voiceKeys` view (`{ provider: { last4, region, ok, checkedAt, error } }`).
  - `PUT /chatbot/voice` — on / hear / speak / dailyMinutes. Refuses `on: true` unless ready (400, plain sentence).
  - `POST /chatbot/voice/keys/:provider` `{ key, region? }` — test, then seal and save; auto-pick + auto-on (above).
  - `DELETE /chatbot/voice/keys/:provider` — remove; a role using it falls back to '' and voice turns off if not ready.
  - `GET /chatbot/voice/voices/:provider` — the voice list (cached 10 min per project+provider).
  - `POST /chatbot/voice/preview` `{ text? }` — a sample in the picked voice ("Hello, my name is {name}…"), audio back.
  - `POST /chatbot/voice/hear` (multipart WAV) — for the panel's demo chat.
  - `recordProjectEvent` on key add/remove and settings change ("added an ElevenLabs key to the voice agent").
- Public (`routes-public/public.router.ts`, next to `/chatbot/chat`):
  - `GET /chatbot` (hello) and socket `chat:hello` add `voice: { on, hear: 'server'|'browser', speak: 'server'|'browser', language }`.
  - `POST /chatbot/talk` — body raw `audio/wav` (≤ 2 MB, header `x-visitor`), origin + key + `chatLimit` + daily
    voice limit → transcribe → the same reply path as `/chatbot/chat` (visitor message saved with `via:'voice'`) →
    `{ heard, reply: { id, text }, speak: true|false }`. Empty transcript → `{ heard: '' }` and nothing saved.
  - `GET /chatbot/speak/:messageId?visitor=…` — the bot's message in that visitor's thread → `audio/mpeg` with
    `Cache-Control: private, max-age=3600`. 404 for anything else (D5).
  - Over-limit / not ready → 409 `voice_off` so `chat.js` hides the mic and goes on in text.
- `chat:send` over the socket stays text-only; audio goes over HTTP (simpler binary handling, same guards).

### chat.js (`routes-public/chat.ts`)

- Hello's `voice` decides everything: off → no mic, no speaker toggle, no voice mode.
- `hear: 'server'` → `recorder()`: `getUserMedia` → AudioWorklet (inline Blob module) → downsample to 16 kHz → WAV;
  energy VAD ends the clip after 1.2 s quiet (after speech began); the orb's rings follow the input level.
  `POST /chatbot/talk` → show `heard` as the visitor bubble, then the reply.
  `hear: 'browser'` → today's Web Speech code.
- `speak: 'server'` → `new Audio(url)` for `/chatbot/speak/:id`; `speak: 'browser'` → today's `speechSynthesis`.
- Keep: the mode switch (text ↔ voice, `mintChatMode`), mute toggle, "speaks only after voice", stop on close,
  tap-to-interrupt, reduced motion, error notes (mic blocked, no mic, nothing heard, network, voice off for today).

### Panel (mint-tenant)

- `src/app/chatbot/_components/VoiceTab.tsx` (new tab `voice`, label "Voice"), `voiceProviders.ts` (the card list:
  id, name, hears, speaks, keyUrl, steps[], needsRegion, docsAnchor).
- RTK endpoints in the existing chatbot service — **grep for each name first**: RTK endpoint names are global and a
  duplicate is silently dropped.
- Cl `Dropdown` for every select (no NativeSelect); key fields as masked inputs with show/hide; modals (if any) via
  the shared Dialog shell + `ModalFooter`; no backdrop blur.
- Demo chat (`DemoChat.tsx`) gets the mic too, using `/chatbot/voice/hear` + `/preview`-style speak, so the owner
  hears the agent before going live.

## Risks / open questions

- Provider docs drift (models renamed, endpoints versioned) — VA-00, and adapters keep model ids in one table.
- Heroku request timeout (30 s): transcribe + AI reply + nothing else must stay under it; speak is a second request.
- Safari needs a user gesture before `Audio.play()` — the mic tap counts; keep playback inside that chain or unlock
  audio on the first tap.
- Costs are the owner's; the daily limit is the only brake. Show "Uses your {provider} account — they bill you" on
  each card.
- The Thinkcrypt site's own ChatWidget and the Hades site don't load `chat.js` — voice there needs them switched to
  `chat.js` (CB-03), out of scope here.
