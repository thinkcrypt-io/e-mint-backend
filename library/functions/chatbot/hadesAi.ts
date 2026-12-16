import HadesAi from '../../models/tenancy/hadesAi.model.js';
import { isSealed, last4, open, seal } from '../../../lib/crypto/secret.js';

/**
 * Hades AI (docs/hades-panel HD-31): the AI a Hades agent answers with when its owner doesn't bring a key. The
 * provider is `hades`; the Anthropic key and the model are the platform's, set by the super admin, never the
 * project's. Kept apart from providers.ts's choices so that file can import this one.
 */

export const HADES_AI = 'hades';
export const HADES_AI_MODEL = 'claude-haiku-5-5';

/**
 * The AI a project's saved provider means. In a Hades project `runpod` is what "Hades's own AI" was saved as before
 * HD-31, so it means Hades AI. Outside Hades nothing may use the platform key.
 */
export const aiOf = (project: any, provider?: string): string | undefined => {
	if (project?.edition === 'hades') return !provider || provider === 'runpod' ? HADES_AI : provider;
	return provider === HADES_AI ? 'runpod' : provider;
};

/** The key opened, for the server's own calls only. '' = none saved (or it can't be opened any more). */
export const hadesAiConfig = async (): Promise<{ apiKey: string; model: string }> => {
	const doc: any = await HadesAi.findOne({ key: HADES_AI }).select('+apiKey').lean();
	let apiKey = '';
	if (doc?.apiKey && isSealed(doc.apiKey)) {
		try {
			apiKey = open(doc.apiKey);
		} catch (e: any) {
			console.error('hades ai key:', e?.message);
		}
	}
	return { apiKey, model: doc?.aiModel || HADES_AI_MODEL };
};

/** What the super admin sees: the key only as its last four characters. */
export const hadesAiView = async () => {
	const doc: any = await HadesAi.findOne({ key: HADES_AI }).lean();
	return { model: doc?.aiModel || HADES_AI_MODEL, hasKey: !!doc?.apiKeyLast4, apiKeyLast4: doc?.apiKeyLast4 || '', updatedAt: doc?.updatedAt || null };
};

export const saveHadesAi = async ({ model, apiKey, clearKey, by }: { model?: string; apiKey?: string; clearKey?: boolean; by?: any }) => {
	const set: any = { updatedBy: by };
	if (model) set.aiModel = model;
	if (apiKey) Object.assign(set, { apiKey: seal(apiKey), apiKeyLast4: last4(apiKey) });
	else if (clearKey) Object.assign(set, { apiKey: '', apiKeyLast4: '' });
	await HadesAi.findOneAndUpdate({ key: HADES_AI }, { $set: set }, { upsert: true, setDefaultsOnInsert: true });
	return hadesAiView();
};
