import Anthropic from '@anthropic-ai/sdk';
import { HADES_AI, hadesAiConfig } from './hadesAi.js';

/**
 * One chatbot answer from the AI the project picked (docs/chatbot D3), with the project's own key (`hades` and
 * `runpod` use the platform's): Claude through the Anthropic SDK, OpenAI and Gemini through their REST APIs. Each runs the same small tool loop (at most 3 rounds):
 * the AI may call a tool (save_lead), we run it and send back what happened, then it writes the reply.
 */

export type Turn = { role: 'user' | 'assistant'; content: string };
export type Tool = { name: string; description: string; parameters: any };
export type AskInput = {
	provider: string;
	model: string;
	apiKey: string;
	system: string;
	turns: Turn[];
	tools: Tool[];
	onTool: (name: string, input: any) => Promise<string>;
	maxTokens?: number;
	/** More to answer from that changes with every question, so it goes after `system`, outside its cache. */
	extra?: string;
};
const whole = (a: AskInput) => (a.extra ? `${a.system}\n\n${a.extra}` : a.system);
/** The tokens one call used, as the provider counted them. */
export type CallUsage = { input: number; output: number; cacheRead: number; cacheWrite5m: number };
/** `calls` has one entry for each call it took: a price can depend on a single call's size, so they aren't added up. */
export type AskResult = { text: string; refused?: boolean; provider: string; model: string; calls: CallUsage[] };

/** Something the team can act on: the key, the model, the account's quota — said plainly. */
export class AiError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

export const MODEL_CHOICES: Record<string, { value: string; label: string }[]> = {
	runpod: [{ value: 'Qwen/Qwen3-8B', label: 'Qwen3 8B on RunPod' }],
	anthropic: [
		{ value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 — fast and low cost (recommended)' },
		{ value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — smarter, costs more' },
		{ value: 'claude-opus-5-5', label: 'Claude Opus 5.5 — the most capable, costs the most' },
	],
};

const ROUNDS = 3;

const explain = (provider: string, status: number, detail: string) => {
	if (provider === 'runpod') {
		if (status === 401 || status === 403) return new AiError(502, 'RunPod refused the server’s key (RUNPOD_API_KEY).');
		if (status === 404) return new AiError(502, 'RunPod has no endpoint with that ID (RUNPOD_ENDPOINT_ID), or the OpenAI route isn’t on.');
		if (status === 429) return new AiError(429, `RunPod is out of credit or busy. ${detail}`.trim());
		if (status === 400) return new AiError(400, `The model turned the request down: ${detail || 'bad request'}`);
		return new AiError(502, 'RunPod didn’t answer — the worker may still be starting (the first reply after a quiet spell can take a minute or more). Try again in a moment.');
	}
	const who = provider === 'anthropic' ? 'Anthropic' : provider === 'openai' ? 'OpenAI' : 'Google';
	if (status === 401 || status === 403) return new AiError(400, `${who} refused the API key. Check it on the Chatbot page.`);
	if (status === 404) return new AiError(400, `${who} doesn’t know that model name. Pick or type another one.`);
	if (status === 429) return new AiError(429, `${who} says the account is over its limit or out of credit. ${detail}`.trim());
	if (status === 400) return new AiError(400, `${who} turned the request down: ${detail || 'bad request'}`);
	return new AiError(502, `${who} didn’t answer (${status || 'no connection'}). Try again in a moment.`);
};

/* ------------------------------------------------- tokens used, by provider */

const claudeUsage = (u: any): CallUsage => ({
	input: u?.input_tokens || 0,
	output: u?.output_tokens || 0,
	cacheRead: u?.cache_read_input_tokens || 0,
	cacheWrite5m: u?.cache_creation_input_tokens || 0,
});
/** OpenAI's, and RunPod's OpenAI-compatible route: cached tokens are counted inside the prompt's. */
const openAiUsage = (u: any): CallUsage => {
	const cached = u?.prompt_tokens_details?.cached_tokens || 0;
	return { input: (u?.prompt_tokens || 0) - cached, output: u?.completion_tokens || 0, cacheRead: cached, cacheWrite5m: 0 };
};
/** Cached tokens are inside the prompt's here too; thinking is billed as output but counted on its own. */
const geminiUsage = (u: any): CallUsage => {
	const cached = u?.cachedContentTokenCount || 0;
	return { input: (u?.promptTokenCount || 0) - cached, output: (u?.candidatesTokenCount || 0) + (u?.thoughtsTokenCount || 0), cacheRead: cached, cacheWrite5m: 0 };
};

/* ---------------------------------------------------------------- Claude */

const askAnthropic = async (a: AskInput): Promise<AskResult> => {
	const client = new Anthropic({ apiKey: a.apiKey, maxRetries: 1, timeout: 45_000 });
	const messages: any[] = a.turns.map(t => ({ role: t.role, content: t.content }));
	const tools = a.tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters }));
	const used = { provider: a.provider, model: a.model, calls: [] as CallUsage[] };
	for (let i = 0; i < ROUNDS; i++) {
		let res: any;
		try {
			res = await client.messages.create({
				model: a.model,
				max_tokens: a.maxTokens || 700,
				system: [{ type: 'text', text: a.system, cache_control: { type: 'ephemeral' } }, ...(a.extra ? [{ type: 'text', text: a.extra }] : [])],
				...(tools.length && { tools }),
				messages,
			} as any);
		} catch (e: any) {
			throw explain('anthropic', e?.status || 0, e?.error?.error?.message || '');
		}
		used.calls.push(claudeUsage(res.usage));
		if (res.stop_reason === 'refusal') return { ...used, text: '', refused: true };
		const text = res.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n').trim();
		const calls = res.content.filter((b: any) => b.type === 'tool_use');
		if (res.stop_reason !== 'tool_use' || !calls.length) return { ...used, text };
		messages.push({ role: 'assistant', content: res.content });
		const results = [];
		for (const call of calls) results.push({ type: 'tool_result', tool_use_id: call.id, content: await a.onTool(call.name, call.input || {}) });
		messages.push({ role: 'user', content: results });
	}
	return { ...used, text: '' };
};

/* ---------------------------------------------------------------- OpenAI */

const post = async (provider: string, url: string, headers: Record<string, string>, body: any, timeout = 45_000) => {
	let res: Response;
	try {
		res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
	} catch {
		throw explain(provider, 0, '');
	}
	const out: any = await res.json().catch(() => null);
	if (!res.ok) throw explain(provider, res.status, String(out?.error?.message || '').slice(0, 300));
	return out;
};

const askOpenAi = async (a: AskInput): Promise<AskResult> => {
	const messages: any[] = [{ role: 'system', content: whole(a) }, ...a.turns.map(t => ({ role: t.role, content: t.content }))];
	const tools = a.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
	const used = { provider: a.provider, model: a.model, calls: [] as CallUsage[] };
	for (let i = 0; i < ROUNDS; i++) {
		const out = await post('openai', 'https://api.openai.com/v1/chat/completions', { Authorization: `Bearer ${a.apiKey}` }, {
			model: a.model,
			messages,
			max_completion_tokens: a.maxTokens || 700,
			...(tools.length && { tools }),
		});
		used.calls.push(openAiUsage(out?.usage));
		const msg = out?.choices?.[0]?.message || {};
		if (msg.refusal) return { ...used, text: '', refused: true };
		const calls: any[] = msg.tool_calls || [];
		if (!calls.length) return { ...used, text: String(msg.content || '').trim() };
		messages.push({ role: 'assistant', content: msg.content || null, tool_calls: calls });
		for (const call of calls) {
			let input = {};
			try {
				input = JSON.parse(call.function?.arguments || '{}');
			} catch {}
			messages.push({ role: 'tool', tool_call_id: call.id, content: await a.onTool(call.function?.name, input) });
		}
	}
	return { ...used, text: '' };
};

/* ---------------------------------------------------------------- RunPod (Qwen) */

/**
 * Mint's own Qwen on a RunPod serverless vLLM endpoint, through its OpenAI-compatible route. The key and endpoint are
 * the server's (RUNPOD_API_KEY, RUNPOD_ENDPOINT_ID), not the project's. No tools: save_lead needs vLLM's tool calling
 * switched on, so the bot answers from its knowledge only. A cold worker takes a while to load the model, so the wait is long.
 */
const askRunpod = async (a: AskInput): Promise<AskResult> => {
	const key = process.env.RUNPOD_API_KEY;
	const endpoint = process.env.RUNPOD_ENDPOINT_ID;
	if (!key || !endpoint) throw new AiError(500, 'RunPod isn’t set up on the server (RUNPOD_API_KEY, RUNPOD_ENDPOINT_ID).');
	const out = await post(
		'runpod',
		`https://api.runpod.ai/v2/${endpoint}/openai/v1/chat/completions`,
		{ Authorization: `Bearer ${key}` },
		{
			model: a.model,
			messages: [{ role: 'system', content: whole(a) }, ...a.turns.map(t => ({ role: t.role, content: t.content }))],
			max_tokens: a.maxTokens || 700,
			temperature: 0.4,
			// Qwen3's thinking mode off: faster and cheaper, and the bot's replies are short
			chat_template_kwargs: { enable_thinking: false },
		},
		170_000
	);
	const raw = String(out?.choices?.[0]?.message?.content || '');
	return { text: raw.replace(/<think>[\s\S]*?<\/think>/g, '').trim(), provider: a.provider, model: a.model, calls: [openAiUsage(out?.usage)] };
};

/* ---------------------------------------------------------------- Gemini */

const askGemini = async (a: AskInput): Promise<AskResult> => {
	const contents: any[] = a.turns.map(t => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.content }] }));
	const tools = a.tools.length ? [{ functionDeclarations: a.tools.map(t => ({ name: t.name, description: t.description, parameters: t.parameters })) }] : undefined;
	const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(a.model)}:generateContent`;
	const used = { provider: a.provider, model: a.model, calls: [] as CallUsage[] };
	for (let i = 0; i < ROUNDS; i++) {
		const out = await post('gemini', url, { 'x-goog-api-key': a.apiKey }, {
			systemInstruction: { parts: [{ text: whole(a) }] },
			contents,
			...(tools && { tools }),
			generationConfig: { maxOutputTokens: a.maxTokens || 700 },
		});
		used.calls.push(geminiUsage(out?.usageMetadata));
		const cand = out?.candidates?.[0];
		if (!cand || cand.finishReason === 'SAFETY' || out?.promptFeedback?.blockReason) return { ...used, text: '', refused: true };
		const parts: any[] = cand.content?.parts || [];
		const calls = parts.filter(p => p.functionCall);
		if (!calls.length) return { ...used, text: parts.map(p => p.text || '').join('').trim() };
		contents.push({ role: 'model', parts });
		const answers = [];
		for (const p of calls) answers.push({ functionResponse: { name: p.functionCall.name, response: { result: await a.onTool(p.functionCall.name, p.functionCall.args || {}) } } });
		contents.push({ role: 'user', parts: answers });
	}
	return { ...used, text: '' };
};

/**
 * Hades AI (docs/hades-panel HD-31): the AI, key and model the super admin chose (Anthropic, OpenAI, Gemini or the
 * RunPod model), whatever the project has saved. What the provider says about that key is for the log, not for the
 * customer. A chosen AI with no key answers on the RunPod model, as Hades agents did before.
 */
const askHades = async (a: AskInput): Promise<AskResult> => {
	const { provider, apiKey, model } = await hadesAiConfig();
	if (provider === 'runpod') return askRunpod({ ...a, provider: 'runpod', model: MODEL_CHOICES.runpod?.[0]?.value || '' });
	const run = provider === 'openai' ? askOpenAi : provider === 'gemini' ? askGemini : askAnthropic;
	try {
		return await run({ ...a, provider, apiKey, model });
	} catch (e: any) {
		console.error(`hades ai (${provider}):`, e?.message);
		throw new AiError(e?.status === 429 ? 429 : 502, 'Hades AI couldn’t answer just now. Try again in a moment.');
	}
};

/* ---------------------------------------------------------------- one long write, with its token use */

export type WriteResult = { text: string; usage: CallUsage; provider: string; model: string };

/**
 * One piece of writing from one long text — no tools, no chat: the website analysis (HD-33). Returns the tokens the
 * provider counted, so the work can be charged by what it used. `hades` runs on the AI the super admin chose.
 */
export const write = async (a: { provider: string; model: string; apiKey: string; system: string; text: string; maxTokens: number }): Promise<WriteResult> => {
	let { provider, model, apiKey } = a;
	if (provider === HADES_AI) ({ provider, model, apiKey } = await hadesAiConfig());
	if (provider === 'runpod') model = MODEL_CHOICES.runpod?.[0]?.value || model;
	if (provider !== 'runpod' && !apiKey) throw new AiError(400, 'Add the AI’s API key on the Chatbot page first.');
	const timeout = 170_000;
	if (provider === 'anthropic') {
		const client = new Anthropic({ apiKey, maxRetries: 1, timeout });
		let res: any;
		try {
			res = await client.messages.create({ model, max_tokens: a.maxTokens, system: a.system, messages: [{ role: 'user', content: a.text }] } as any);
		} catch (e: any) {
			throw explain('anthropic', e?.status || 0, e?.error?.error?.message || '');
		}
		const text = (res.content || []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n').trim();
		return { text, provider, model, usage: claudeUsage(res.usage) };
	}
	if (provider === 'gemini') {
		const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
		const out = await post('gemini', url, { 'x-goog-api-key': apiKey }, { systemInstruction: { parts: [{ text: a.system }] }, contents: [{ role: 'user', parts: [{ text: a.text }] }], generationConfig: { maxOutputTokens: a.maxTokens } }, timeout);
		const text = (out?.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || '').join('').trim();
		return { text, provider, model, usage: geminiUsage(out?.usageMetadata) };
	}
	// OpenAI and RunPod's OpenAI-compatible route
	const runpod = provider === 'runpod';
	if (runpod && (!process.env.RUNPOD_API_KEY || !process.env.RUNPOD_ENDPOINT_ID)) throw new AiError(500, 'RunPod isn’t set up on the server (RUNPOD_API_KEY, RUNPOD_ENDPOINT_ID).');
	const out = await post(
		provider,
		runpod ? `https://api.runpod.ai/v2/${process.env.RUNPOD_ENDPOINT_ID}/openai/v1/chat/completions` : 'https://api.openai.com/v1/chat/completions',
		{ Authorization: `Bearer ${runpod ? process.env.RUNPOD_API_KEY : apiKey}` },
		{
			model,
			messages: [{ role: 'system', content: a.system }, { role: 'user', content: a.text }],
			...(runpod ? { max_tokens: a.maxTokens, temperature: 0.3, chat_template_kwargs: { enable_thinking: false } } : { max_completion_tokens: a.maxTokens }),
		},
		timeout
	);
	const text = String(out?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
	return { text, provider, model, usage: openAiUsage(out?.usage) };
};

export const ask = (a: AskInput): Promise<AskResult> => {
	if (a.provider === HADES_AI) return askHades(a);
	if (a.provider === 'runpod') return askRunpod(a);
	if (!a.apiKey) throw new AiError(400, 'Add the AI’s API key on the Chatbot page first.');
	if (!a.model) throw new AiError(400, 'Pick a model on the Chatbot page first.');
	if (a.provider === 'openai') return askOpenAi(a);
	if (a.provider === 'gemini') return askGemini(a);
	return askAnthropic(a);
};
