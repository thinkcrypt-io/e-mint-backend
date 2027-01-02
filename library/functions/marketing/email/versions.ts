import { MarketingVersion } from '../../../models/tenancy/marketing.model.js';
import { TenancyError, isId } from '../../tenancy.function.js';

/**
 * Earlier versions of an email (docs/marketing/EMAIL_SMS.md §23), a saved one's or a campaign's. The designer saves every second or
 * two, so one is kept when the work pauses: what it was before the first change in ten minutes, or before someone else's.
 */

const APART_MS = () => (process.env.NODE_ENV !== 'production' && Number(process.env.EMAIL_VERSION_MS)) || 10 * 60_000;
const MOST = 25;

type Was = { _id: any; subject?: string; preview?: string; design?: any; updatedAt?: Date; by?: string };

/** Called after a save, with what was there before it. Never in the way of the save. */
export const keepVersion = async (was: Was, by: string) => {
	try {
		if (!was.design?.rows?.length) return;
		const savedAt = was.updatedAt || new Date();
		if (Date.now() - new Date(savedAt).getTime() < APART_MS() && (was.by || '') === by) return;
		await MarketingVersion.create({ of: was._id, subject: was.subject || '', preview: was.preview || '', design: was.design, by: was.by || '', savedAt });
		const old = await MarketingVersion.find({ of: was._id }, { _id: 1 }).sort({ savedAt: -1 }).skip(MOST).lean();
		if (old.length) await MarketingVersion.deleteMany({ _id: { $in: old.map((o: any) => o._id) } });
	} catch (e: any) {
		console.error('email version:', e?.message);
	}
};

/** GET /email/versions?of — newest first, without their designs. */
export const listVersions = async (of: any) => {
	if (!isId(of)) return { doc: [] };
	const rows = await MarketingVersion.find({ of }, { design: 0 }).sort({ savedAt: -1 }).limit(MOST).lean();
	return { doc: rows.map((v: any) => ({ _id: String(v._id), subject: v.subject, by: v.by, savedAt: v.savedAt })) };
};

export const getVersion = async (id: any) => {
	const v: any = isId(id) && (await MarketingVersion.findOne({ _id: id }).lean());
	if (!v) throw new TenancyError(404, 'This version isn’t here any more. They’re kept for 90 days.');
	return { _id: String(v._id), subject: v.subject, preview: v.preview, design: v.design, by: v.by, savedAt: v.savedAt };
};

export const dropVersions = (of: any) => MarketingVersion.deleteMany({ of }).catch(() => null);
