import { AssemblyAI, Azure, Cartesia, Deepgram, ElevenLabs, Google, Groq, OpenAI } from './adapters.js';
import type { Adapter } from './adapters.js';
import { VoiceError } from './shared.js';
import type { Cred, Spoken, Voice } from './shared.js';
import ChatbotSettings from '../../../models/tenancy/chatbotSettings.model.js';
import { open } from '../../../../lib/crypto/secret.js';

export { VoiceError } from './shared.js';
export type { Voice, Spoken } from './shared.js';

/** The speech services a project can bring its own key for (docs/voice). `browser` is the free, keyless option. */
export const VOICE_PROVIDERS = ['openai', 'elevenlabs', 'deepgram', 'groq', 'google', 'azure', 'cartesia', 'assemblyai'] as const;
export type VoiceProvider = (typeof VOICE_PROVIDERS)[number];

export const ADAPTERS: Record<VoiceProvider, Adapter> = { openai: OpenAI, elevenlabs: ElevenLabs, deepgram: Deepgram, groq: Groq, google: Google, azure: Azure, cartesia: Cartesia, assemblyai: AssemblyAI };

/** What each can do — the panel's "Hears / Speaks" chips and the pickers' lists. */
export const VOICE_CAN: Record<string, { hear: boolean; speak: boolean }> = Object.fromEntries([
	...VOICE_PROVIDERS.map(p => [p, { hear: ADAPTERS[p].hears, speak: ADAPTERS[p].speaks }]),
	['browser', { hear: true, speak: true }],
]);

export const isProvider = (p: any): p is VoiceProvider => (VOICE_PROVIDERS as readonly string[]).includes(p);

export const MAX_WAV_BYTES = 2 * 1024 * 1024;

/** Check a key with the provider's cheapest calls. Returns '' when good, else the sentence to show. */
export const testKey = async (provider: VoiceProvider, cred: Cred): Promise<string> => {
	try {
		await ADAPTERS[provider].test(cred);
		return '';
	} catch (e: any) {
		if (e instanceof VoiceError) return e.message;
		return `${ADAPTERS[provider].name} didn’t answer. Try again in a moment.`;
	}
};

export const keyOf = (s: any, provider: string): Cred | null => {
	const k = s?.voiceKeys?.[provider];
	if (!k?.key) return null;
	try {
		return { key: open(k.key), region: k.region || '' };
	} catch {
		return null;
	}
};

/** The saved settings with their sealed keys (the panel never sees these). */
export const settingsWithKeys = async (): Promise<any> => ChatbotSettings.findOne({}).select('+voiceKeys').lean();

/** A role's provider is ready when it is `browser` or has a key that passed its test. */
const roleReady = (s: any, role: 'hear' | 'speak') => {
	const p = s?.voice?.[role]?.provider;
	if (!p) return false;
	if (p === 'browser') return true;
	return isProvider(p) && VOICE_CAN[p][role] && !!s?.voiceKeys?.[p]?.ok && !!s?.voiceKeys?.[p]?.key;
};

/** Voice is on for visitors only when the owner switched it on and both roles have somewhere to go. */
export const ready = (s: any): boolean => !!s?.voice?.on && roleReady(s, 'hear') && roleReady(s, 'speak');
export const readyRoles = (s: any) => ({ hear: roleReady(s, 'hear'), speak: roleReady(s, 'speak') });

/** What the panel sees of the keys: last 4, region, last test — never the key. */
export const keysView = (s: any) => {
	const out: Record<string, any> = {};
	for (const [p, k] of Object.entries<any>(s?.voiceKeys || {})) if (k) out[p] = { last4: k.last4 || '', region: k.region || '', ok: !!k.ok, checkedAt: k.checkedAt || null, error: k.error || '' };
	return out;
};

/** What chat.js needs: is voice on, and where each side runs. */
export const publicVoice = (s: any) => {
	if (!ready(s)) return { on: false };
	const hear = s.voice.hear.provider === 'browser' ? 'browser' : 'server';
	const speak = s.voice.speak.provider === 'browser' ? 'browser' : 'server';
	return { on: true, hear, speak, language: s.voice.hear.language || 'auto' };
};

const cache = new Map<string, { at: number; list: Voice[] }>();
export const voicesOf = async (provider: VoiceProvider, cred: Cred, language?: string, cacheKey?: string): Promise<Voice[]> => {
	const ck = cacheKey ? `${cacheKey}:${provider}:${language || ''}` : '';
	const hit = ck ? cache.get(ck) : null;
	if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.list;
	const list = await ADAPTERS[provider].voices(cred, language);
	if (ck) cache.set(ck, { at: Date.now(), list });
	return list;
};
export const forgetVoices = (cacheKey: string) => {
	for (const k of [...cache.keys()]) if (k.startsWith(`${cacheKey}:`)) cache.delete(k);
};

/** Speech → text with the project's Hearing provider. */
export const hear = async (s: any, wav: Buffer): Promise<string> => {
	const h = s?.voice?.hear;
	if (!h?.provider || h.provider === 'browser') throw new VoiceError(409, 'Hearing runs in the visitor’s browser here.', 'off');
	const a = ADAPTERS[h.provider as VoiceProvider];
	const cred = keyOf(s, h.provider);
	if (!a?.transcribe || !cred) throw new VoiceError(409, 'Voice isn’t set up.', 'off');
	if (wav.length > MAX_WAV_BYTES || wav.length < 100) throw new VoiceError(400, 'That recording is too long or empty.', 'bad');
	return a.transcribe(cred, { wav, language: h.language, model: h.model || undefined });
};

/** The reply as plain speech: no markdown, links or emoji noise, and short enough for one provider call. */
export const speakable = (text: string, max = 4000): string =>
	String(text || '')
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.replace(/https?:\/\/\S+/g, '')
		.replace(/[*_#>`~|]+/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, max);

/** Text → speech with the project's Speaking provider. */
export const speak = async (s: any, text: string, opts: { cacheKey?: string } = {}): Promise<Spoken> => {
	const sp = s?.voice?.speak;
	if (!sp?.provider || sp.provider === 'browser') throw new VoiceError(409, 'Speaking runs in the visitor’s browser here.', 'off');
	const a = ADAPTERS[sp.provider as VoiceProvider];
	const cred = keyOf(s, sp.provider);
	if (!a?.speak || !cred) throw new VoiceError(409, 'Voice isn’t set up.', 'off');
	let voice = sp.voice || a.defaultVoice || '';
	if (!voice) voice = (await voicesOf(sp.provider, cred, s?.voice?.hear?.language, opts.cacheKey))[0]?.id || '';
	const clean = speakable(text, a.maxChars);
	if (!clean) throw new VoiceError(400, 'Nothing to say.', 'bad');
	return a.speak(cred, { text: clean, voice, model: sp.model || undefined });
};
