import HadesAi from '../../models/tenancy/hadesAi.model.js';
import { isSealed, last4, open, seal } from '../../../lib/crypto/secret.js';

/**
 * Hades AI (docs/hades-panel HD-31): the AI a Hades agent answers with when its owner doesn't bring a key. The
 * provider is `hades`; which AI that is (Anthropic, OpenAI, Gemini or the RunPod model), its key and its model are the
 * platform's, set by the super admin, never the project's. Kept apart from providers.ts's choices so that file can
 * import this one.
 */

export const HADES_AI = 'hades';
export const HADES_AI_MODEL = 'claude-haiku-5-5';
/** Replies a day per agent on Hades AI until the super admin sets another (HD-34). */
export const HADES_DAILY_CAP = 500;

/** The AIs Hades AI can be, and where each one's model and sealed key live on the document. */
export const HADES_AIS = ['anthropic', 'openai', 'gemini', 'runpod'] as const;
export type HadesAiName = (typeof HADES_AIS)[number];
type KeyedAi = Exclude<HadesAiName, 'runpod'>;
const FIELDS: Record<KeyedAi, { model: string; key: string; last4: string; fallback: string }> = {
	anthropic: { model: 'aiModel', key: 'apiKey', last4: 'apiKeyLast4', fallback: HADES_AI_MODEL },
	openai: { model: 'openaiModel', key: 'openaiKey', last4: 'openaiKeyLast4', fallback: 'gpt-5-mini' },
	gemini: { model: 'geminiModel', key: 'geminiKey', last4: 'geminiKeyLast4', fallback: 'gemini-2.5-flash' },
};
const keyed = (ai?: string): ai is KeyedAi => !!ai && ai in FIELDS;

/**
 * The AI a project's saved provider means. In a Hades project `runpod` is what "Hades's own AI" was saved as before
 * HD-31, so it means Hades AI. Outside Hades nothing may use the platform key.
 */
export const aiOf = (project: any, provider?: string): string | undefined => {
	if (project?.edition === 'hades') return !provider || provider === 'runpod' ? HADES_AI : provider;
	return provider === HADES_AI ? 'runpod' : provider;
};

const unseal = (value: string, ai: string) => {
	if (!value || !isSealed(value)) return '';
	try {
		return open(value);
	} catch (e: any) {
		console.error(`hades ai ${ai} key:`, e?.message);
		return '';
	}
};

const load = () =>
	HadesAi.findOne({ key: HADES_AI })
		.select('+apiKey +openaiKey +geminiKey')
		.lean() as Promise<any>;

/**
 * For the server's own calls only: the chosen AI with its key opened. A chosen AI with no key (or one that can't be
 * opened any more) comes back as the RunPod model, as Hades agents answered before HD-31. `ai` asks for one AI's
 * saved key and model whichever is chosen (the Test button).
 */
export const hadesAiConfig = async (ai?: string): Promise<{ provider: HadesAiName; apiKey: string; model: string }> => {
	const doc = await load();
	const want = (ai || doc?.provider || 'anthropic') as HadesAiName;
	if (!keyed(want)) return { provider: 'runpod', apiKey: '', model: '' };
	const f = FIELDS[want];
	const apiKey = unseal(doc?.[f.key], want);
	if (!apiKey && !ai) return { provider: 'runpod', apiKey: '', model: '' };
	return { provider: want, apiKey, model: doc?.[f.model] || f.fallback };
};

/**
 * The most replies one agent on Hades AI gives a day (HD-34). The platform pays for each, so an owner's own
 * "replies a day" can only go lower than this, never higher.
 */
export const hadesDailyCap = async (): Promise<number> => {
	const doc: any = await HadesAi.findOne({ key: HADES_AI }, { dailyCap: 1 }).lean();
	return doc?.dailyCap || HADES_DAILY_CAP;
};

/** What the super admin sees: the chosen AI, and each one's model and key as its last four characters. */
export const hadesAiView = async () => {
	const doc: any = await HadesAi.findOne({ key: HADES_AI }).lean();
	const provider = (doc?.provider || 'anthropic') as HadesAiName;
	const ais = Object.fromEntries(
		(Object.keys(FIELDS) as KeyedAi[]).map(ai => {
			const f = FIELDS[ai];
			return [ai, { model: doc?.[f.model] || f.fallback, hasKey: !!doc?.[f.last4], apiKeyLast4: doc?.[f.last4] || '' }];
		})
	) as Record<KeyedAi, { model: string; hasKey: boolean; apiKeyLast4: string }>;
	/** What actually answers: the chosen AI, or the RunPod model while it has no key. */
	const answering: HadesAiName = keyed(provider) && !ais[provider].hasKey ? 'runpod' : provider;
	return { provider, answering, ais, dailyCap: doc?.dailyCap || HADES_DAILY_CAP, updatedAt: doc?.updatedAt || null };
};

/** `provider` picks the AI that answers; `ai` names whose key or model `apiKey` / `model` / `clearKey` change. */
export const saveHadesAi = async ({ provider, ai, model, apiKey, clearKey, dailyCap, by }: { provider?: string; ai?: string; model?: string; apiKey?: string; clearKey?: boolean; dailyCap?: number; by?: any }) => {
	const set: any = { updatedBy: by };
	if (provider) set.provider = provider;
	if (dailyCap) set.dailyCap = dailyCap;
	if (keyed(ai)) {
		const f = FIELDS[ai];
		if (model) set[f.model] = model;
		if (apiKey) Object.assign(set, { [f.key]: seal(apiKey), [f.last4]: last4(apiKey) });
		else if (clearKey) Object.assign(set, { [f.key]: '', [f.last4]: '' });
	}
	await HadesAi.findOneAndUpdate({ key: HADES_AI }, { $set: set }, { upsert: true, setDefaultsOnInsert: true });
	return hadesAiView();
};
