import mongoose from 'mongoose';
import DocExtraction from '../../models/tenancy/docExtraction.model.js';
import HadesLedger from '../../models/tenancy/hadesLedger.model.js';
import TenantProject from '../../models/tenancy/tenantProject.model.js';
import WebExtraction from '../../models/tenancy/webExtraction.model.js';
import { aiOf, HADES_AI } from '../chatbot/hadesAi.js';
import { CHANNELS, chatModels } from '../chatbot/kit.js';
import { dailyLimitOf, settingsOf, startOfDay } from '../chatbot/reply.js';
import { usedToday } from '../chatbot/voice/usage.js';
import { hadesPricing } from '../hadesPricing.function.js';
import { runUnscoped } from '../tenantScope.function.js';
import { KNOWLEDGE_LIMITS } from './knowledgeCredits.js';
import { creditUse, zoneOf } from './metering.js';
import { selling } from './settings.js';
import { liveWallet, planRuns } from './wallet.js';

/**
 * The Usage page (docs/hades-panel HD-36): the credits left, what took them in the last 30 days, and the limits that
 * are really applied. The wallet is the organization's, so its credits are every Hades's; the limits are this one's.
 * What a plan says about agents, websites and seats isn't here, as nothing holds anyone to it yet (HD-25).
 */

const DAY = 24 * 3600 * 1000;
const WINDOW = 30;
const SPENT = ['reply', 'analysis', 'knowledge'];
const channelName = (note: string) => (note === 'demo chat' ? 'Test chat' : CHANNELS.find(c => c.value === note)?.label || 'Other');

export const hadesUsage = async (project: any, { tz, everyHades }: { tz?: string; /** may see the organization's other Hades by name */ everyHades?: boolean } = {}) => {
	const organization = project.organization?._id || project.organization;
	const [pricing, sale, settings, m] = await Promise.all([hadesPricing(), selling(), settingsOf(), chatModels()]);
	const wallet = await liveWallet(organization, pricing);
	const timezone = zoneOf(tz);
	const match = { organization: new mongoose.Types.ObjectId(String(organization)), mode: 'live', kind: { $in: SPENT }, createdAt: { $gte: new Date(Date.now() - WINDOW * DAY) } };
	const mine = { scope: 'project', project: project._id };
	const [use, days, kinds, projects, answers, daily, voiceSeconds, files, websites]: any[] = await Promise.all([
		creditUse(organization, wallet.balance, timezone),
		HadesLedger.aggregate([
			{ $match: match },
			{ $group: { _id: { day: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone } }, kind: '$kind' }, amount: { $sum: '$amount' } } },
		]),
		HadesLedger.aggregate([
			{ $match: match },
			// A reply's note is its channel; the others' is a website or a file, which would be a row each.
			{ $group: { _id: { kind: '$kind', note: { $cond: [{ $eq: ['$kind', 'reply'] }, '$note', ''] } }, amount: { $sum: '$amount' }, times: { $sum: 1 } } },
		]),
		everyHades ? HadesLedger.aggregate([{ $match: match }, { $group: { _id: '$project', amount: { $sum: '$amount' }, times: { $sum: 1 } } }]) : [],
		m ? m.messages.countDocuments({ role: 'assistant', createdAt: { $gte: startOfDay() } }) : 0,
		dailyLimitOf(settings ? { ...settings, provider: aiOf(project, settings.provider) } : { provider: HADES_AI }),
		usedToday(),
		DocExtraction.countDocuments(mine),
		WebExtraction.countDocuments(mine),
	]);

	const byDay: Record<string, any> = {};
	for (const d of days) (byDay[d._id.day] ||= { reply: 0, analysis: 0, knowledge: 0 })[d._id.kind] = Math.abs(d.amount) / 1000;
	const dayOf = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
	const series = [...new Set(Array.from({ length: WINDOW }, (_, i) => dayOf(Date.now() - (WINDOW - 1 - i) * DAY)))].map(day => ({ day, reply: 0, analysis: 0, knowledge: 0, ...byDay[day] }));

	const rows: Record<string, any> = {};
	for (const k of kinds) {
		const label = k._id.kind === 'reply' ? channelName(k._id.note) : k._id.kind === 'analysis' ? 'Website analysis' : 'Generated knowledge';
		const row = (rows[`${k._id.kind}:${label}`] ||= { kind: k._id.kind, label, times: 0, credits: 0 });
		row.times += k.times;
		row.credits += Math.abs(k.amount) / 1000;
	}
	const names: any[] = projects.length > 1 ? await runUnscoped(() => TenantProject.find({ _id: { $in: projects.map((p: any) => p._id) }, organization }, { name: 1 }).lean()) : [];

	const trial = (pricing.plans || []).find((p: any) => p.period === 'trial' && p.active !== false);
	const plan = planRuns(wallet.plan) ? wallet.plan : wallet.plan ? null : trial;
	const provider = aiOf(project, settings?.provider) || HADES_AI;
	const most = (a: any, b: any) => b.credits - a.credits || b.times - a.times;
	return {
		credits: Math.max(0, wallet.balance) / 1000,
		/** Running out stops Hades AI only once credits can be bought (metering.ts). */
		needed: sale?.mode === 'live',
		/** This Hades answers on its owner's own key: its replies take no credits. */
		ownKey: provider !== HADES_AI,
		plan: plan ? { name: plan.name, period: plan.period, credits: plan.includedCredits || 0, paidUntil: plan.paidUntil || null, ending: !!plan.ending } : null,
		use,
		series,
		by: Object.values(rows).sort(most),
		/** Only when more than one Hades used credits. */
		projects: names.length ? projects.map((p: any) => ({ name: names.find(n => String(n._id) === String(p._id))?.name || 'A deleted Hades', times: p.times, credits: Math.abs(p.amount) / 1000, here: String(p._id) === String(project._id) })).sort(most) : [],
		limits: {
			answers: { used: answers, limit: daily.limit, by: daily.by },
			voice: settings?.voice?.on ? { usedSeconds: voiceSeconds, minutes: Number(settings.voice.dailyMinutes) || 60 } : null,
			files: { used: files, limit: KNOWLEDGE_LIMITS.files },
			websites: { used: websites, limit: KNOWLEDGE_LIMITS.websites, pages: KNOWLEDGE_LIMITS.pages },
			/** When the daily ones start again. */
			resetsAt: new Date(startOfDay().getTime() + DAY),
		},
	};
};
