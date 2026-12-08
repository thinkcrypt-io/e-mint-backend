/** Shared plumbing for the voice adapters (docs/voice VA-02): plain-sentence errors, a 15 s timeout, base-URL overrides. */

export class VoiceError extends Error {
	status: number;
	/** Why, for the panel to branch on ('refused', 'limit', 'bad', 'down'). */
	kind: string;
	constructor(status: number, message: string, kind = 'down') {
		super(message);
		this.status = status;
		this.kind = kind;
	}
}

export type Cred = { key: string; region?: string };
export type Voice = { id: string; name: string; lang?: string };
export type Spoken = { mime: string; audio: Buffer };

export const TIMEOUT_MS = 15000;

/** `VOICE_BASE_<PROVIDER>` points an adapter at a stand-in server (the smoke test) — never set in production. */
export const baseOf = (provider: string, fallback: string) => (process.env[`VOICE_BASE_${provider.toUpperCase()}`] || fallback).replace(/\/+$/, '');

const DISABLED = /(has not been used|is disabled|SERVICE_DISABLED|not enabled|accessNotConfigured)/i;

/** One failed call as one sentence the owner can act on. Never carries the key or the request. */
export const failure = (who: string, status: number, body = '', hint = ''): VoiceError => {
	const detail = String(body || '').replace(/\s+/g, ' ').replace(/key[=:]\s*\S+/gi, 'key=…').slice(0, 160);
	if (DISABLED.test(body) && status === 403) return new VoiceError(400, `${who}: ${hint || 'the speech API isn’t enabled for this key’s project'}.`, 'refused');
	if (status === 401 || status === 403) return new VoiceError(400, `${who} refused the key. Check you copied all of it${hint ? ` and ${hint}` : ''}.`, 'refused');
	if (status === 429) return new VoiceError(429, `${who} says the account is over its limit or out of credit.`, 'limit');
	if (status === 402) return new VoiceError(400, `${who} says the account needs credit or a payment method.`, 'limit');
	if (status === 400 || status === 404 || status === 413 || status === 415 || status === 422)
		return new VoiceError(400, `${who} turned the request down${detail ? `: ${detail}` : ''}.`, 'bad');
	return new VoiceError(502, `${who} didn’t answer (${status || 'no connection'}). Try again in a moment.`, 'down');
};

/** fetch with a timeout; a non-2xx becomes a VoiceError. */
export const call = async (who: string, url: string, init: any = {}, hint = ''): Promise<Response> => {
	let res: Response;
	try {
		res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
	} catch (e: any) {
		throw new VoiceError(502, `${who} didn’t answer in time. Try again in a moment.`, 'down');
	}
	if (!res.ok) {
		const body = await res.text().catch(() => '');
		throw failure(who, res.status, body, hint);
	}
	return res;
};

export const json = async (who: string, url: string, init: any = {}, hint = ''): Promise<any> => {
	const res = await call(who, url, init, hint);
	try {
		return await res.json();
	} catch {
		throw new VoiceError(502, `${who} sent back something Mint couldn’t read.`, 'down');
	}
};

export const bytes = async (who: string, url: string, init: any = {}, hint = '') => {
	const res = await call(who, url, init, hint);
	const audio = Buffer.from(await res.arrayBuffer());
	return { audio, mime: (res.headers.get('content-type') || '').split(';')[0] || 'audio/mpeg' };
};

/** A WAV as a multipart file part. */
export const wavForm = (wav: Buffer, fields: Record<string, string | undefined>, field = 'file') => {
	const f = new FormData();
	f.append(field, new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
	for (const [k, v] of Object.entries(fields)) if (v) f.append(k, v);
	return f;
};

/** A short silent WAV (16 kHz mono 16-bit) — a cheap, valid clip for key tests. */
export const silentWav = (ms = 200): Buffer => {
	const samples = Math.round((16000 * ms) / 1000);
	const data = Buffer.alloc(samples * 2);
	const h = Buffer.alloc(44);
	h.write('RIFF', 0);
	h.writeUInt32LE(36 + data.length, 4);
	h.write('WAVEfmt ', 8);
	h.writeUInt32LE(16, 16);
	h.writeUInt16LE(1, 20);
	h.writeUInt16LE(1, 22);
	h.writeUInt32LE(16000, 24);
	h.writeUInt32LE(32000, 28);
	h.writeUInt16LE(2, 32);
	h.writeUInt16LE(16, 34);
	h.write('data', 36);
	h.writeUInt32LE(data.length, 40);
	return Buffer.concat([h, data]);
};

const BCP47: Record<string, string> = { en: 'en-US', bn: 'bn-BD', hi: 'hi-IN', ar: 'ar-SA', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', pt: 'pt-BR', ur: 'ur-PK', id: 'id-ID', tr: 'tr-TR', ja: 'ja-JP', zh: 'zh-CN', ru: 'ru-RU', it: 'it-IT', ko: 'ko-KR', ta: 'ta-IN', ne: 'ne-NP' };
/** 'bn' → 'bn-BD' for the providers that want a full locale; 'auto' / '' → English. */
export const locale = (lang?: string) => (!lang || lang === 'auto' ? 'en-US' : lang.includes('-') ? lang : BCP47[lang] || `${lang}-${lang.toUpperCase()}`);
/** 'bn-BD' → 'bn' for the providers that want a two-letter code; 'auto' → ''. */
export const short = (lang?: string) => (!lang || lang === 'auto' ? '' : lang.split('-')[0].toLowerCase());
