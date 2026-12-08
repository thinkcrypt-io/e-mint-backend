import ChatbotVoiceUsage from '../../../models/tenancy/chatbotVoiceUsage.model.js';
import { scopeKey } from '../../tenantScope.function.js';

/**
 * The daily voice limit (docs/voice D6): seconds per project per UTC day, heard = the clip's length, spoken =
 * characters ÷ 15. Counted in memory and saved to ChatbotVoiceUsage so a restart doesn't reset it.
 * Runs inside the project's scope.
 */
const day = () => new Date().toISOString().slice(0, 10);
const mem = new Map<string, number>();
const loaded = new Set<string>();

export const spokenSeconds = (chars: number) => Math.ceil(chars / 15);

export const usedToday = async (): Promise<number> => {
	const k = `${scopeKey()}:${day()}`;
	if (!loaded.has(k)) {
		const doc: any = await ChatbotVoiceUsage.findOne({ day: day() }).lean();
		mem.set(k, Math.max(mem.get(k) || 0, Number(doc?.seconds) || 0));
		loaded.add(k);
		// Yesterday's keys are of no use
		for (const old of [...mem.keys()]) if (!old.endsWith(day())) (mem.delete(old), loaded.delete(old));
	}
	return mem.get(k) || 0;
};

export const overLimit = async (dailyMinutes: number | undefined): Promise<boolean> => (await usedToday()) >= (Number(dailyMinutes) || 60) * 60;

export const addUsage = async (seconds: number) => {
	if (!(seconds > 0)) return;
	await usedToday();
	const k = `${scopeKey()}:${day()}`;
	mem.set(k, (mem.get(k) || 0) + seconds);
	await ChatbotVoiceUsage.updateOne({ day: day() }, { $inc: { seconds } }, { upsert: true }).catch((e: any) => console.error('voice usage:', e?.message));
};
