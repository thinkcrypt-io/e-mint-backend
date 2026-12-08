import { VoiceError, baseOf, bytes, call, json, locale, short, silentWav, wavForm } from './shared.js';
import type { Cred, Spoken, Voice } from './shared.js';

/**
 * One adapter per speech provider (docs/voice VA-02, endpoints checked in VA-00). Same shape each:
 *   test(c)                         throws VoiceError when the key isn't good (the cheapest calls the provider has)
 *   transcribe(c, {wav, language, model}) → text      WAV, 16 kHz mono, 16-bit — no transcoding anywhere
 *   speak(c, {text, voice, model})  → { mime, audio }
 *   voices(c, language?)            → [{ id, name, lang }]
 * Model ids sit in MODELS so a rename is one line. No key, audio or URL with a key is ever logged.
 */
export type Adapter = {
	name: string;
	hears: boolean;
	speaks: boolean;
	test: (c: Cred) => Promise<void>;
	transcribe?: (c: Cred, a: { wav: Buffer; language?: string; model?: string }) => Promise<string>;
	speak?: (c: Cred, a: { text: string; voice?: string; model?: string }) => Promise<Spoken>;
	voices: (c: Cred, language?: string) => Promise<Voice[]>;
	/** Longest text one speak call takes. */
	maxChars?: number;
	/** The voice used when the owner picked none; '' = the first one from voices(). */
	defaultVoice?: string;
};

export const MODELS = {
	openaiHear: 'gpt-transcribe',
	openaiSpeak: 'gpt-4o-mini-tts',
	elevenHear: 'scribe_v2',
	elevenSpeak: 'eleven_multilingual_v2',
	deepgramHear: 'nova-3',
	groqHear: 'whisper-large-v3-turbo',
	cartesiaHear: 'ink-whisper',
	cartesiaSpeak: 'sonic-3.6',
	cartesiaVersion: '2026-08-14',
};

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const enc = (s: string) => encodeURIComponent(s);
const need = (c: Cred) => {
	if (!c.key) throw new VoiceError(400, 'No key.', 'refused');
	return c.key;
};

/* ---------------------------------------------------------------- OpenAI */
const OPENAI_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse', 'marin', 'cedar'];
const openai = (): string => baseOf('openai', 'https://api.openai.com');
const openaiAuth = (c: Cred) => ({ Authorization: `Bearer ${need(c)}` });

export const OpenAI: Adapter = {
	name: 'OpenAI',
	hears: true,
	speaks: true,
	maxChars: 4000,
	defaultVoice: 'coral',
	test: async c => void (await json('OpenAI', `${openai()}/v1/models`, { headers: openaiAuth(c) })),
	transcribe: async (c, { wav, language, model }) => {
		const m = model || MODELS.openaiHear;
		const lang = short(language);
		const f = wavForm(wav, { model: m });
		// gpt-transcribe takes a list; the older models one `language`
		if (lang) f.append(m === 'gpt-transcribe' ? 'languages[]' : 'language', lang);
		const j = await json('OpenAI', `${openai()}/v1/audio/transcriptions`, { method: 'POST', headers: openaiAuth(c), body: f });
		return String(j.text || '').trim();
	},
	speak: async (c, { text, voice, model }) =>
		bytes('OpenAI', `${openai()}/v1/audio/speech`, {
			method: 'POST',
			headers: { ...openaiAuth(c), 'Content-Type': 'application/json' },
			body: JSON.stringify({ model: model || MODELS.openaiSpeak, voice: voice || 'coral', input: text, response_format: 'mp3' }),
		}),
	voices: async () => OPENAI_VOICES.map(id => ({ id, name: id[0].toUpperCase() + id.slice(1) })),
};

/* ---------------------------------------------------------------- ElevenLabs */
const eleven = (): string => baseOf('elevenlabs', 'https://api.elevenlabs.io');
const elevenAuth = (c: Cred) => ({ 'xi-api-key': need(c) });

export const ElevenLabs: Adapter = {
	name: 'ElevenLabs',
	hears: true,
	speaks: true,
	maxChars: 4500,
	defaultVoice: '',
	test: async c => void (await json('ElevenLabs', `${eleven()}/v2/voices?page_size=1`, { headers: elevenAuth(c) }, 'gave it the Voices (read) permission')),
	transcribe: async (c, { wav, language, model }) => {
		const f = wavForm(wav, { model_id: model || MODELS.elevenHear, language_code: short(language) || undefined });
		const j = await json('ElevenLabs', `${eleven()}/v1/speech-to-text`, { method: 'POST', headers: elevenAuth(c), body: f }, 'gave it the Speech to Text permission');
		return String(j.text || '').trim();
	},
	speak: async (c, { text, voice, model }) =>
		bytes(
			'ElevenLabs',
			`${eleven()}/v1/text-to-speech/${enc(voice || '')}?output_format=mp3_44100_128`,
			{ method: 'POST', headers: { ...elevenAuth(c), 'Content-Type': 'application/json' }, body: JSON.stringify({ text, model_id: model || MODELS.elevenSpeak }) },
			'gave it the Text to Speech permission'
		),
	voices: async c => {
		const out: Voice[] = [];
		let token = '';
		for (let i = 0; i < 3; i++) {
			const j = await json('ElevenLabs', `${eleven()}/v2/voices?page_size=100${token ? `&next_page_token=${enc(token)}` : ''}`, { headers: elevenAuth(c) });
			for (const v of j.voices || []) out.push({ id: v.voice_id, name: v.name, lang: v.labels?.language || v.labels?.accent || '' });
			if (!j.has_more || !j.next_page_token) break;
			token = j.next_page_token;
		}
		return out;
	},
};

/* ---------------------------------------------------------------- Deepgram */
const deepgram = (): string => baseOf('deepgram', 'https://api.deepgram.com');
const dgAuth = (c: Cred) => ({ Authorization: `Token ${need(c)}` });
const DG_VOICES = ['thalia', 'andromeda', 'helena', 'apollo', 'arcas', 'aries', 'asteria', 'orpheus', 'zeus', 'luna', 'athena', 'atlas', 'draco', 'hera', 'hermes', 'hyperion', 'janus', 'juno', 'jupiter', 'mars', 'minerva', 'neptune', 'odysseus', 'ophelia', 'pandora', 'phoebe', 'pluto', 'saturn', 'selene', 'theia', 'vesta', 'cora', 'cordelia', 'delia', 'electra', 'harmonia', 'iris', 'amalthea'];

export const Deepgram: Adapter = {
	name: 'Deepgram',
	hears: true,
	speaks: true,
	maxChars: 1900,
	defaultVoice: 'aura-2-thalia-en',
	test: async c => void (await json('Deepgram', `${deepgram()}/v1/projects`, { headers: dgAuth(c) })),
	transcribe: async (c, { wav, language, model }) => {
		const lang = short(language);
		const q = `model=${enc(model || MODELS.deepgramHear)}&smart_format=true&${lang ? `language=${enc(lang)}` : 'detect_language=true'}`;
		const j = await json('Deepgram', `${deepgram()}/v1/listen?${q}`, { method: 'POST', headers: { ...dgAuth(c), 'Content-Type': 'audio/wav' }, body: wav });
		return String(j.results?.channels?.[0]?.alternatives?.[0]?.transcript || '').trim();
	},
	speak: async (c, { text, voice, model }) =>
		bytes('Deepgram', `${deepgram()}/v1/speak?model=${enc(voice || model || 'aura-2-thalia-en')}`, {
			method: 'POST',
			headers: { ...dgAuth(c), 'Content-Type': 'application/json' },
			body: JSON.stringify({ text }),
		}),
	// Deepgram has no voices endpoint: the English Aura-2 list from its docs
	voices: async () => DG_VOICES.map(v => ({ id: `aura-2-${v}-en`, name: v[0].toUpperCase() + v.slice(1), lang: 'en' })),
};

/* ---------------------------------------------------------------- Groq */
const groq = (): string => baseOf('groq', 'https://api.groq.com');

export const Groq: Adapter = {
	name: 'Groq',
	hears: true,
	speaks: false,
	test: async c => void (await json('Groq', `${groq()}/openai/v1/models`, { headers: { Authorization: `Bearer ${need(c)}` } })),
	transcribe: async (c, { wav, language, model }) => {
		const f = wavForm(wav, { model: model || MODELS.groqHear, language: short(language) || undefined, response_format: 'json' });
		const j = await json('Groq', `${groq()}/openai/v1/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${need(c)}` }, body: f });
		return String(j.text || '').trim();
	},
	voices: async () => [],
};

/* ---------------------------------------------------------------- Google Cloud (key in the x-goog-api-key header, never the URL) */
const gSpeech = (): string => baseOf('google_speech', 'https://speech.googleapis.com');
const gTts = (): string => baseOf('google_tts', 'https://texttospeech.googleapis.com');
const gAuth = (c: Cred) => ({ 'x-goog-api-key': need(c) });

const googleRecognize = async (c: Cred, wav: Buffer, language?: string) => {
	const j = await json(
		'Google',
		`${gSpeech()}/v1/speech:recognize`,
		{
			method: 'POST',
			headers: { ...gAuth(c), 'Content-Type': 'application/json' },
			body: JSON.stringify({ config: { encoding: 'LINEAR16', sampleRateHertz: 16000, languageCode: locale(language), enableAutomaticPunctuation: true }, audio: { content: wav.subarray(44).toString('base64') } }),
		},
		'the Cloud Speech-to-Text API is turned on for the key’s project'
	);
	return (j.results || []).map((r: any) => r.alternatives?.[0]?.transcript || '').join(' ').trim();
};

export const Google: Adapter = {
	name: 'Google',
	hears: true,
	speaks: true,
	maxChars: 4500,
	defaultVoice: '',
	// Both APIs must be on: a key can pass one and fail the other
	test: async c => {
		await json('Google', `${gTts()}/v1/voices?languageCode=en-US`, { headers: gAuth(c) }, 'the Cloud Text-to-Speech API is turned on for the key’s project');
		await googleRecognize(c, silentWav(), 'en');
	},
	transcribe: (c, { wav, language }) => googleRecognize(c, wav, language),
	speak: async (c, { text, voice }) => {
		const name = voice || '';
		const lang = name.split('-').slice(0, 2).join('-') || 'en-US';
		const j = await json(
			'Google',
			`${gTts()}/v1/text:synthesize`,
			{
				method: 'POST',
				headers: { ...gAuth(c), 'Content-Type': 'application/json' },
				body: JSON.stringify({ input: { text }, voice: { languageCode: lang, ...(name && { name }) }, audioConfig: { audioEncoding: 'MP3' } }),
			},
			'the Cloud Text-to-Speech API is turned on for the key’s project'
		);
		return { mime: 'audio/mpeg', audio: Buffer.from(String(j.audioContent || ''), 'base64') };
	},
	voices: async (c, language) => {
		const q = language && language !== 'auto' ? `?languageCode=${enc(locale(language))}` : '';
		const j = await json('Google', `${gTts()}/v1/voices${q}`, { headers: gAuth(c) });
		return (j.voices || []).map((v: any) => ({ id: v.name, name: `${v.name} (${String(v.ssmlGender || '').toLowerCase()})`, lang: v.languageCodes?.[0] || '' }));
	},
};

/* ---------------------------------------------------------------- Azure AI Speech (needs the resource's region) */
const azHost = (kind: 'stt' | 'tts', c: Cred) => {
	const region = String(c.region || '').trim().toLowerCase();
	if (!/^[a-z0-9]{3,30}$/.test(region)) throw new VoiceError(400, 'Azure needs the region of the Speech resource, like eastus.', 'bad');
	return baseOf('azure', `https://${region}.${kind}.speech.microsoft.com`);
};
const azAuth = (c: Cred) => ({ 'Ocp-Apim-Subscription-Key': need(c) });
const xml = (s: string) => s.replace(/[<>&"']/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[ch] as string));

export const Azure: Adapter = {
	name: 'Azure',
	hears: true,
	speaks: true,
	maxChars: 4000,
	defaultVoice: 'en-US-JennyNeural',
	test: async c => void (await json('Azure', `${azHost('tts', c)}/cognitiveservices/voices/list`, { headers: azAuth(c) }, 'the region matches the Speech resource')),
	transcribe: async (c, { wav, language }) => {
		const j = await json('Azure', `${azHost('stt', c)}/speech/recognition/conversation/cognitiveservices/v1?language=${enc(locale(language))}&format=simple`, {
			method: 'POST',
			headers: { ...azAuth(c), 'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000', Accept: 'application/json' },
			body: wav,
		}, 'the region matches the Speech resource');
		return j.RecognitionStatus === 'Success' ? String(j.DisplayText || '').trim() : '';
	},
	speak: async (c, { text, voice }) => {
		const v = voice || 'en-US-JennyNeural';
		const lang = v.split('-').slice(0, 2).join('-') || 'en-US';
		return bytes('Azure', `${azHost('tts', c)}/cognitiveservices/v1`, {
			method: 'POST',
			headers: { ...azAuth(c), 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'mint-voice' },
			body: `<speak version='1.0' xml:lang='${lang}'><voice xml:lang='${lang}' name='${xml(v)}'>${xml(text)}</voice></speak>`,
		}, 'the region matches the Speech resource');
	},
	voices: async (c, language) => {
		const j = await json('Azure', `${azHost('tts', c)}/cognitiveservices/voices/list`, { headers: azAuth(c) });
		const want = language && language !== 'auto' ? short(language) : '';
		return (Array.isArray(j) ? j : [])
			.filter((v: any) => !want || String(v.Locale || '').toLowerCase().startsWith(want))
			.map((v: any) => ({ id: v.ShortName, name: `${v.DisplayName} (${String(v.Gender || '').toLowerCase()})`, lang: v.Locale || '' }));
	},
};

/* ---------------------------------------------------------------- Cartesia */
const cartesia = (): string => baseOf('cartesia', 'https://api.cartesia.ai');
const cAuth = (c: Cred) => ({ Authorization: `Bearer ${need(c)}`, 'Cartesia-Version': MODELS.cartesiaVersion });
const cVoices = async (c: Cred, limit = 100): Promise<Voice[]> => {
	const j = await json('Cartesia', `${cartesia()}/voices?limit=${limit}`, { headers: cAuth(c) });
	const list = Array.isArray(j) ? j : j.data || j.voices || [];
	return list.map((v: any) => ({ id: v.id, name: v.name, lang: v.language || '' }));
};

export const Cartesia: Adapter = {
	name: 'Cartesia',
	hears: true,
	speaks: true,
	maxChars: 4000,
	defaultVoice: '',
	test: async c => void (await cVoices(c, 1)),
	transcribe: async (c, { wav, language, model }) => {
		// Always a language: without one Cartesia may translate other languages into English
		const f = wavForm(wav, { model: model || MODELS.cartesiaHear, language: short(language) || 'en' });
		const j = await json('Cartesia', `${cartesia()}/stt`, { method: 'POST', headers: cAuth(c), body: f });
		return String(j.text || '').trim();
	},
	speak: async (c, { text, voice, model }) =>
		bytes('Cartesia', `${cartesia()}/tts/bytes`, {
			method: 'POST',
			headers: { ...cAuth(c), 'Content-Type': 'application/json' },
			body: JSON.stringify({ model_id: model || MODELS.cartesiaSpeak, transcript: text, voice: { mode: 'id', id: voice }, output_format: { container: 'mp3', sample_rate: 44100, bit_rate: 128000 }, language: 'en' }),
		}),
	voices: c => cVoices(c),
};

/* ---------------------------------------------------------------- AssemblyAI (upload → transcript → poll, ≤ 15 s) */
const assembly = (): string => baseOf('assemblyai', 'https://api.assemblyai.com');
const aAuth = (c: Cred) => ({ authorization: need(c) });

export const AssemblyAI: Adapter = {
	name: 'AssemblyAI',
	hears: true,
	speaks: false,
	test: async c => void (await json('AssemblyAI', `${assembly()}/v2/transcript?limit=1`, { headers: aAuth(c) })),
	transcribe: async (c, { wav, language }) => {
		const started = Date.now();
		const up = await json('AssemblyAI', `${assembly()}/v2/upload`, { method: 'POST', headers: { ...aAuth(c), 'Content-Type': 'application/octet-stream' }, body: wav });
		const lang = short(language);
		const made = await json('AssemblyAI', `${assembly()}/v2/transcript`, {
			method: 'POST',
			headers: { ...aAuth(c), 'Content-Type': 'application/json' },
			body: JSON.stringify({ audio_url: up.upload_url, ...(lang ? { language_code: lang } : { language_detection: true }) }),
		});
		const wait = Number(process.env.VOICE_POLL_MS) || 700;
		while (Date.now() - started < 14000) {
			await sleep(wait);
			const t = await json('AssemblyAI', `${assembly()}/v2/transcript/${enc(made.id)}`, { headers: aAuth(c) });
			if (t.status === 'completed') return String(t.text || '').trim();
			if (t.status === 'error') throw new VoiceError(400, `AssemblyAI couldn’t read that audio${t.error ? `: ${String(t.error).slice(0, 120)}` : ''}.`, 'bad');
		}
		throw new VoiceError(502, 'AssemblyAI took too long to hear that. Try again.', 'down');
	},
	voices: async () => [],
};

void call;
