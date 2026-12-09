import express from 'express';
import mongoose from 'mongoose';
import { compiledByRoute, syncDynamicModels } from '../dynamicModels.function.js';
import { isAccountingProject } from '../accountingPanel.function.js';

/**
 * Mint Accounting's Account Statement (docs/accounting AC-12; DiziCashier's Accounts → Account Statement): one
 * account's journal lines between two days, each with the running balance, after the balance it had before the first
 * day ("Previous Balance"). In / Out are from the account's side: an asset or expense account's In is a debit, any
 * other account's In is a credit — so the balance is the one the Chart of Accounts shows (engine.ts recompute).
 *
 *   GET /accounting/statement?account=<id>&from=YYYY-MM-DD&to=YYYY-MM-DD&tz=<minutes, Date#getTimezoneOffset>
 */

const DAY = 86400000;
const r2 = (n: any) => Math.round((Number(n) || 0) * 100) / 100;
const M = (route: string) => {
	const Model = compiledByRoute(route);
	if (!Model) throw Object.assign(new Error(`The books’ ${route} aren’t set up`), { status: 409 });
	return Model;
};
const isId = (v: any) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);
const isDay = (v: any) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
/** A YYYY-MM-DD day's local midnight as a UTC instant (tz = minutes behind UTC). */
const dayStart = (day: string, tz: number) => new Date(Date.parse(`${day}T00:00:00Z`) + tz * 60000);

/** What each journal line came from, in DiziCashier's words. */
export const SOURCE_LABELS: Record<string, string> = {
	sale: 'Sale',
	sale_return: 'Sale return',
	product_return: 'Customer return',
	exchange: 'Exchange',
	purchase: 'Purchase',
	purchase_return: 'Purchase return',
	payment: 'Payment',
	expense: 'Expense',
	income: 'Income',
	transfer: 'Transfer',
	voucher: 'Voucher',
	cheque: 'Cheque',
	stock_adjustment: 'Stock adjustment',
	production: 'Production',
	opening: 'Opening balance',
};

export const accountStatement = async (opts: { account: string; from?: string; to?: string; tz?: number; limit?: number }) => {
	if (!isId(opts.account)) throw Object.assign(new Error('Pick an account'), { status: 400 });
	const tz = Number.isFinite(opts.tz) ? Number(opts.tz) : 0;
	const account: any = await M('accounts').findById(opts.account, { name: 1, type: 1, group: 1, balance: 1 }).lean();
	if (!account) throw Object.assign(new Error('That account isn’t in the books'), { status: 404 });
	const debitNature = account.type === 'asset' || account.type === 'expense';
	const sign = debitNature ? 1 : -1;
	const id = new mongoose.Types.ObjectId(opts.account);
	const from = isDay(opts.from) ? dayStart(opts.from as string, tz) : null;
	const to = isDay(opts.to) ? new Date(dayStart(opts.to as string, tz).getTime() + DAY) : null;
	const J = M('journal');

	let previous = 0;
	if (from) {
		const [p] = await J.aggregate([
			{ $match: { account: id, date: { $lt: from } } },
			{ $group: { _id: null, debit: { $sum: '$debit' }, credit: { $sum: '$credit' } } },
		]);
		previous = r2(sign * ((p?.debit || 0) - (p?.credit || 0)));
	}
	const match: any = { account: id };
	if (from || to) match.date = { ...(from && { $gte: from }), ...(to && { $lt: to }) };
	const limit = Math.min(Math.max(Number(opts.limit) || 5000, 1), 5000);
	const lines: any[] = await J.find(match, { date: 1, voucherNo: 1, sourceType: 1, sourceId: 1, trader: 1, note: 1, debit: 1, credit: 1 })
		.sort({ date: 1, _id: 1 })
		.limit(limit + 1)
		.lean();
	const more = lines.length > limit;
	if (more) lines.pop();

	const traderIds = [...new Set(lines.map(l => l.trader && String(l.trader)).filter(isId))];
	const traders: any[] = traderIds.length ? await M('traders').find({ _id: { $in: traderIds } }, { name: 1 }).lean() : [];
	const traderName = new Map(traders.map(t => [String(t._id), t.name]));

	let balance = previous;
	let totalIn = 0;
	let totalOut = 0;
	const rows = lines.map(l => {
		const d = r2(l.debit);
		const c = r2(l.credit);
		const inn = debitNature ? d : c;
		const out = debitNature ? c : d;
		balance = r2(balance + inn - out);
		totalIn += inn;
		totalOut += out;
		const who = l.trader ? traderName.get(String(l.trader)) : '';
		const what = SOURCE_LABELS[l.sourceType] || '';
		return {
			_id: String(l._id),
			date: l.date,
			voucherNo: l.voucherNo || '',
			sourceType: l.sourceType || '',
			sourceId: l.sourceId ? String(l.sourceId) : '',
			reference: [what, who, l.note].filter(Boolean).join(' · '),
			in: inn,
			out,
			balance,
		};
	});
	return {
		account: { _id: String(account._id), name: account.name, type: account.type, group: account.group },
		from: opts.from || null,
		to: opts.to || null,
		previous,
		rows,
		totalIn: r2(totalIn),
		totalOut: r2(totalOut),
		closing: balance,
		more,
	};
};

export const accountStatementRouter = () => {
	const router = express.Router();
	router.use(async (req: any, res: any, next: any) => {
		if (!isAccountingProject(req.project)) return res.status(404).json({ message: 'Only accounting projects have account statements' });
		await syncDynamicModels();
		next();
	});
	router.get('/', async (req: any, res: any) => {
		try {
			const [statement, settings]: any = await Promise.all([
				accountStatement({ account: String(req.query.account || ''), from: req.query.from, to: req.query.to, tz: Number(req.query.tz) }),
				M('accounting-settings').findOne({}, { currency: 1 }).lean(),
			]);
			res.status(200).json({ ...statement, currency: settings?.currency || '৳' });
		} catch (e: any) {
			res.status(e?.status || 500).json({ message: e?.message || 'The statement couldn’t load' });
		}
	});
	return router;
};
