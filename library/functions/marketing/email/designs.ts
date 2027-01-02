import { MarketingEmail, MarketingSection } from '../../../models/tenancy/marketing.model.js';
import { storeOf } from '../../commerce/store.js';
import { sendOrgMail } from '../../mail.function.js';
import { TenancyError, isId } from '../../tenancy.function.js';
import { grants } from '../../tenantPermissions.function.js';
import { MarketingContact } from '../../../models/tenancy/marketing.model.js';
import { allowTest, settingsOn, text } from '../common.js';
import { LIVE } from '../contacts.js';
import { addressOf } from '../mail.js';
import { SAMPLE_CODE, linkBase, type Person } from '../sms.js';
import { personOf } from '../who.js';
import { brandOf } from './brand.js';
import { checkEmail } from './checks.js';
import { cleanImage } from './clean.js';
import { personalize, renderEmail } from './render.js';
import { sectionsFor } from './sections.js';
import { startersFor } from './starters.js';
import { fill } from './tags.js';
import { checkDoc } from './validate.js';
import { dropVersions, keepVersion } from './versions.js';

/**
 * Saved emails, their preview and test, the ready designs, and a store's products for one (docs/marketing/EMAIL_SMS.md
 * ES-11, ES-12). `design` is the document of types.ts, checked by validate.ts on every save.
 */

const MOST = 200;
const PAGE = 24;

const view = (d: any) => ({ _id: String(d._id), name: d.name, subject: d.subject || '', preview: d.preview || '', design: d.design, rev: d.rev || 0, updatedAt: d.updatedAt, updatedBy: d.updatedBy || '' });

/** GET /email/designs?page&search */
export const listDesigns = async (q: any) => {
	const page = Math.max(1, Math.floor(Number(q.page) || 1));
	const search = text(q.search, 80);
	const filter = search ? { name: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } } : {};
	const [rows, total] = await Promise.all([
		MarketingEmail.find(filter)
			.sort({ updatedAt: -1 })
			.skip((page - 1) * PAGE)
			.limit(PAGE)
			.lean(),
		MarketingEmail.countDocuments(filter),
	]);
	return { doc: rows.map(view), total, page, limit: PAGE };
};

export const getDesign = async (id: any) => {
	const d = isId(id) && (await MarketingEmail.findOne({ _id: id }).lean());
	if (!d) throw new TenancyError(404, 'This email isn’t here any more.');
	return view(d);
};

const partsOf = (body: any) => ({
	...(body.name !== undefined && { name: text(body.name, 80) || 'Untitled email' }),
	...(body.subject !== undefined && { subject: text(body.subject, 200) }),
	...(body.preview !== undefined && { preview: text(body.preview, 200) }),
	...(body.design !== undefined && { design: checkDoc(body.design) }),
});

export const createDesign = async (req: any, body: any) => {
	const parts = partsOf({ name: '', design: { version: 1, settings: {}, rows: [] }, ...(body || {}) });
	if ((await MarketingEmail.countDocuments({})) >= MOST) throw new TenancyError(400, `A project can keep ${MOST} saved emails. Delete some you don’t need.`);
	return view((await MarketingEmail.create({ ...parts, rev: 1, updatedBy: req.user?.name || '' })).toObject());
};

/** PUT /email/designs/:id — { rev, name?, subject?, preview?, design? }: `rev` is the one it was opened with, so two people can't lose each other's work. */
export const saveDesign = async (req: any, id: any, body: any) => {
	const parts = partsOf(body || {});
	const was = await getDesign(id);
	const d =
		Number(body?.rev) === was.rev &&
		(await MarketingEmail.findOneAndUpdate({ _id: id, rev: was.rev }, { $set: { ...parts, updatedBy: req.user?.name || '' }, $inc: { rev: 1 } }, { new: true }).lean());
	if (d) {
		if (parts.design) await keepVersion({ ...was, by: was.updatedBy }, req.user?.name || '');
		return view(d);
	}
	throw Object.assign(new TenancyError(409, `${(await getDesign(id)).updatedBy || 'Someone'} changed this email while you had it open.`, 'changed'), { extra: { by: was.updatedBy } });
};

export const deleteDesign = async (id: any) => {
	if (isId(id) && (await MarketingEmail.deleteOne({ _id: id })).deletedCount) await dropVersions(id);
	return { ok: true };
};

/* ---------------------------------------------------- preview and test */

/** The email for one of the contacts: the one named, else the newest with an email address. */
const drawFor = async (req: any) => {
	const settings = await settingsOn();
	const body = req.body || {};
	const doc = checkDoc(body.doc);
	const subject = text(body.subject, 200);
	const preview = text(body.preview, 200);
	const [brand, contact] = await Promise.all([
		brandOf(req.project),
		isId(body.contact) ? MarketingContact.findOne({ _id: body.contact, ...LIVE }).lean() : MarketingContact.findOne({ email: { $type: 'string' }, ...LIVE }).sort({ createdAt: -1 }).lean(),
	]);
	const person: Person = contact ? personOf(contact) : {};
	const mine = personalize(renderEmail(doc, brand, { subject, preview }), { person, unsubscribe: `https://${linkBase()}/${SAMPLE_CODE}` });
	return {
		settings,
		brand,
		view: {
			...mine,
			subject: fill(subject, person, false),
			preview: fill(preview, person, false),
			for: contact ? { _id: String((contact as any)._id), name: person.name || '', email: person.email || '' } : null,
			bytes: Buffer.byteLength(mine.html),
			checks: checkEmail(doc, { brand, subject, preview, details: settings.details, html: mine.html }),
		},
	};
};

/** POST /email/preview — { doc, subject, preview, contact? }: as it will be sent, its plain text, and what's in the way. */
export const previewEmail = async (req: any) => (await drawFor(req)).view;

/** POST /email/read — a design from elsewhere, like one somebody's AI wrote: as it would be saved, or what's wrong with it. */
export const readDesign = async (body: any) => ({ design: checkDoc(body?.design), subject: text(body?.subject, 200), preview: text(body?.preview, 200) });

/** POST /email/test — the same, sent to `to` from the account campaigns go out through. */
export const testEmail = async (req: any) => {
	const to = addressOf(req.body?.to);
	const { settings, brand, view: mail } = await drawFor(req);
	const empty = mail.checks.find(c => c.code === 'empty');
	if (empty) throw new TenancyError(400, empty.text);
	if (!settings.mail?.account) throw new TenancyError(409, 'Choose the email account campaigns go out through first, in Marketing settings.', 'mail_not_connected');
	allowTest(String(req.project._id));
	await sendOrgMail(
		{ to, subject: `Test: ${mail.subject || brand.name}`, text: mail.text, html: mail.html },
		{ organization: req.project.organization, project: req.project._id, account: String(settings.mail.account), kind: 'test', sentBy: req.user?._id }
	);
	return { ok: true, message: `Sent to ${to}. Look in your inbox, and in the spam folder if it isn’t there.` };
};

/** GET /email/starters?lang — the ready designs, in this project's look. */
export const listStarters = async (req: any) => ({ doc: startersFor(await brandOf(req.project), req.query?.lang === 'bn' ? 'bn' : 'en') });

/* ------------------------------------------------------------ sections */

const MOST_SECTIONS = 100;
const sectionView = (s: any) => ({ _id: String(s._id), name: s.name, row: s.row, by: s.by || '', createdAt: s.createdAt });

/** GET /email/sections?lang — the ready ones in this project's look, and those people kept. */
export const listSections = async (req: any) => {
	const [brand, mine] = await Promise.all([brandOf(req.project), MarketingSection.find({}).sort({ createdAt: -1 }).limit(MOST_SECTIONS).lean()]);
	return { ready: sectionsFor(brand, req.query?.lang === 'bn' ? 'bn' : 'en'), mine: mine.map(sectionView) };
};

/** POST /email/sections — { name, row }: kept to use again. */
export const keepSection = async (req: any, body: any) => {
	const [row] = checkDoc({ rows: [body?.row] }).rows;
	const blocks = row.columns.flatMap(c => c.blocks);
	if (!blocks.length && !row.picture) throw new TenancyError(400, 'This section is empty. Put something in it first.');
	if (blocks.some(b => b.type === 'footer')) throw new TenancyError(400, 'The footer comes with every email already.');
	if ((await MarketingSection.countDocuments({})) >= MOST_SECTIONS) throw new TenancyError(400, `A project can keep ${MOST_SECTIONS} sections. Delete some you don’t need.`);
	return sectionView((await MarketingSection.create({ name: text(body?.name, 80) || 'My section', row, by: req.user?.name || '' })).toObject());
};

/** PUT /email/sections/:id — { name } */
export const nameSection = async (id: any, body: any) => {
	const name = text(body?.name, 80);
	if (!name) throw new TenancyError(400, 'Give it a name.');
	const s = isId(id) && (await MarketingSection.findOneAndUpdate({ _id: id }, { $set: { name } }, { new: true }).lean());
	if (!s) throw new TenancyError(404, 'This section isn’t here any more.');
	return sectionView(s);
};

export const deleteSection = async (id: any) => {
	if (isId(id)) await MarketingSection.deleteOne({ _id: id });
	return { ok: true };
};

/* ------------------------------------------------------ store products */

const money = (n: number, currency: string) => {
	const sign = ({ BDT: '৳', USD: '$', INR: '₹', GBP: '£', EUR: '€' } as Record<string, string>)[currency];
	return `${sign || `${currency} `}${n.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(n) ? 0 : 2 })}`;
};
const round = (n: number) => Math.round(n * 100) / 100;

/** GET /email/products?search — products on sale, as an email shows them; `store: false` where there's no store, or this person can't see its products. */
export const emailProducts = async (req: any) => {
	const none = { store: false, doc: [], address: '' };
	if (req.project.type !== 'ecommerce') return none;
	const store = await storeOf().catch(() => null);
	const route = store?.installed.product?.route;
	if (!store || !route || !grants(req.permissions, [`view-${route}`])) return none;
	const search = text(req.query?.search, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const [rows, brand] = await Promise.all([
		store
			.M('product')
			.find({ status: 'active', archivedAt: null, ...(search && { $or: ['name', 'sku'].map(k => ({ [k]: { $regex: search, $options: 'i' } })) }) }, { name: 1, slug: 1, images: 1, price: 1, salePrice: 1, priceAfterTax: 1, compareAtPrice: 1, taxAdded: 1 })
			.sort({ createdAt: -1 })
			.limit(30)
			.lean(),
		brandOf(req.project),
	]);
	const { currency } = store.answers.store;
	return {
		store: true,
		address: brand.products || '',
		doc: rows.map((p: any) => {
			// What the customer pays; the old price with the same tax on it.
			const now = p.priceAfterTax || p.salePrice || p.price || 0;
			const was = round(Math.max(p.compareAtPrice || 0, p.price || 0) * (1 + (p.taxAdded || 0) / 100));
			const first = Array.isArray(p.images) ? p.images[0] : p.images;
			const image = cleanImage(typeof first === 'string' ? first : first?.url || first?.src);
			const href = brand.products && (p.slug || !brand.products.includes('{slug}')) ? brand.products.replace(/\{id\}/g, String(p._id)).replace(/\{slug\}/g, encodeURIComponent(p.slug || '')) : '';
			return { record: String(p._id), title: p.name, ...(image && { image }), price: money(now, currency), ...(was > now && { was: money(was, currency) }), ...(href && { href }) };
		}),
	};
};
