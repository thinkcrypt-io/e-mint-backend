import express from 'express';
import mongoose from 'mongoose';
import { compiledByRoute, syncDynamicModels } from '../dynamicModels.function.js';
import { ACCOUNTING_REPORTS, isAccountingProject } from '../accountingPanel.function.js';
import { SOURCE_LABELS } from './statement.js';

/**
 * Mint Accounting's reports (docs/accounting AC-16; DiziCashier's /reportdashboard and /report/<name>): each report is
 * a few filters → Generate → one printable table. Every report here reads what the books already keep — the journal
 * (money), stock moves (quantities), the documents (sales, purchases, expenses …) and the traders, accounts and
 * products — so a figure is the one the Chart of Accounts, a trader's balance or the Stock List shows.
 *
 *   GET /accounting/reports              → the list: key, title, group and each report's filters
 *   GET /accounting/reports/:key?from=YYYY-MM-DD&to=…&on=…&month=YYYY-MM&tz=<minutes>&<filter>=…
 *
 * A report answers one shape, so one page draws them all: `columns` (kind text | date | code | money | qty | percent,
 * an optional `group` for a two-line header like DiziCashier's "Paid Amount"), `rows` (cells by column key; `_style`
 * heading | sub | total | subtotal, `_link` { route, id } for the code column), `totals` (the Total row, or null) and
 * `notes` (lines under the table).
 */

const DAY = 86400000;
const r2 = (n: any) => Math.round((Number(n) || 0) * 100) / 100;
const r3 = (n: any) => Math.round((Number(n) || 0) * 1000) / 1000;
const M = (route: string) => {
	const Model = compiledByRoute(route);
	if (!Model) throw Object.assign(new Error(`The books’ ${route} aren’t set up`), { status: 409 });
	return Model;
};
const isId = (v: any) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);
const oid = (v: string) => new mongoose.Types.ObjectId(v);
const isDay = (v: any) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const dayStart = (day: string, tz: number) => new Date(Date.parse(`${day}T00:00:00Z`) + tz * 60000);
const yes = (v: any) => v === true || v === 'true' || v === '1' || v === 'on';

/** Where a document of each journal / stock source type opens (its books route). */
const SOURCE_ROUTE: Record<string, string> = {
	sale: 'sales',
	sale_return: 'sale-returns',
	product_return: 'product-returns',
	exchange: 'exchanges',
	purchase: 'purchases',
	purchase_return: 'purchase-returns',
	payment: 'trader-payments',
	expense: 'expenses',
	income: 'incomes',
	transfer: 'transfers',
	voucher: 'vouchers',
	cheque: 'cheques',
	stock_adjustment: 'stock-adjustments',
	adjustment: 'stock-adjustments',
	transfer_stock: 'stock-transfers',
	production: 'productions',
};
const STOCK_LABELS: Record<string, string> = {
	opening: 'Opening stock',
	purchase: 'Purchase',
	purchase_return: 'Purchase return',
	sale: 'Sale',
	sale_return: 'Sale return',
	product_return: 'Customer return',
	exchange: 'Exchange',
	adjustment: 'Stock adjustment',
	transfer: 'Stock transfer',
	production: 'Production',
};
const STOCK_ROUTE: Record<string, string> = { ...SOURCE_ROUTE, adjustment: 'stock-adjustments', transfer: 'stock-transfers' };

// ── Filters ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ReportFilter = {
	key: string;
	kind: 'range' | 'date' | 'month' | 'trader' | 'product' | 'account' | 'category' | 'warehouse' | 'check' | 'choice';
	label: string;
	required?: boolean;
	/** trader: customer | supplier. account: which accounts the picker lists ({ field: value } query). */
	of?: string;
	where?: Record<string, string>;
	options?: { value: string; label: string }[];
	/** check: on unless the reader turns it off (DiziCashier's ticked boxes). */
	on?: boolean;
};

const F = {
	range: (required = false): ReportFilter => ({ key: 'range', kind: 'range', label: 'Date Range', required }),
	date: (label: string): ReportFilter => ({ key: 'on', kind: 'date', label, required: true }),
	customer: (): ReportFilter => ({ key: 'trader', kind: 'trader', label: 'Customer', of: 'customer' }),
	supplier: (): ReportFilter => ({ key: 'trader', kind: 'trader', label: 'Supplier', of: 'supplier' }),
	product: (): ReportFilter => ({ key: 'product', kind: 'product', label: 'Item' }),
	category: (): ReportFilter => ({ key: 'category', kind: 'category', label: 'Categories' }),
	check: (key: string, label: string, on = false): ReportFilter => ({ key, kind: 'check', label, on }),
};

type Ctx = {
	q: Record<string, any>;
	tz: number;
	/** The range's first instant, and the instant after its last day (null when open). */
	from: Date | null;
	to: Date | null;
	/** `on` (a single day): the instant after it — balances "as on" that day. */
	until: Date | null;
	check: (key: string, on?: boolean) => boolean;
	id: (key: string) => string | null;
};
type Column = { key: string; label: string; kind?: 'text' | 'date' | 'code' | 'money' | 'qty' | 'percent'; group?: string };
type Out = { columns: Column[]; rows: any[]; totals?: Record<string, any> | null; notes?: string[]; subtitle?: string };
type Def = { filters: ReportFilter[]; run: (c: Ctx) => Promise<Out> };

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A `date` match for the range. */
const inRange = (c: Ctx, field = 'date') => (c.from || c.to ? { [field]: { ...(c.from && { $gte: c.from }), ...(c.to && { $lt: c.to }) } } : {});

/** _id → a field (name by default) for the records of a route. */
const namesOf = async (route: string, ids: any[], field = 'name') => {
	const list = [...new Set(ids.filter(Boolean).map(String))].filter(isId);
	if (!list.length) return new Map<string, string>();
	const docs: any[] = await M(route).find({ _id: { $in: list } }, { [field]: 1 }).lean();
	return new Map(docs.map(d => [String(d._id), d[field] || '']));
};

const sum = (rows: any[], keys: string[]) => Object.fromEntries(keys.map(k => [k, r2(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0))]));
const link = (route: string | undefined, id: any) => (route && id ? { route, id: String(id) } : undefined);
const money = (key: string, label: string, group?: string): Column => ({ key, label, kind: 'money', ...(group && { group }) });
const qty = (key: string, label: string): Column => ({ key, label, kind: 'qty' });
const text = (key: string, label: string): Column => ({ key, label });
const DATE: Column = { key: 'date', label: 'Date', kind: 'date' };
const CODE = (label = 'Voucher No'): Column => ({ key: 'code', label, kind: 'code' });

/** Debit − credit of each account (or trader) on journal lines that match. */
const journalSums = async (match: any, by: '$account' | '$trader' = '$account') => {
	const rows = await M('journal').aggregate([{ $match: match }, { $group: { _id: by, d: { $sum: '$debit' }, c: { $sum: '$credit' } } }]);
	return new Map<string, { d: number; c: number }>(rows.map((r: any) => [String(r._id), { d: r.d || 0, c: r.c || 0 }]));
};

/** An account's balance from its own side: assets and expenses are debit − credit, everything else credit − debit. */
const natural = (type: string, d: number, c: number) => (type === 'asset' || type === 'expense' ? d - c : c - d);

// ── Trader reports ───────────────────────────────────────────────────────────────────────────────────────────────────

/** One trader's journal lines (they only ever sit on Receivable / Payable) with the running balance. */
const traderStatement = async (c: Ctx, kind: 'customer' | 'supplier', detail: boolean): Promise<Out> => {
	const trader = c.id('trader');
	if (!trader) throw Object.assign(new Error(`Pick a ${kind}`), { status: 400 });
	const sign = kind === 'customer' ? 1 : -1;
	const J = M('journal');
	let previous = 0;
	if (c.from) {
		const [p] = await J.aggregate([{ $match: { trader: oid(trader), date: { $lt: c.from } } }, { $group: { _id: null, d: { $sum: '$debit' }, c: { $sum: '$credit' } } }]);
		previous = r2(sign * ((p?.d || 0) - (p?.c || 0)));
	}
	const lines: any[] = await J.find({ trader: oid(trader), ...inRange(c) }).sort({ date: 1, _id: 1 }).limit(5000).lean();
	const items = new Map<string, any[]>();
	if (detail) {
		const route = kind === 'customer' ? 'sales' : 'purchases';
		const type = kind === 'customer' ? 'sale' : 'purchase';
		const ids = lines.filter(l => l.sourceType === type).map(l => l.sourceId);
		const docs: any[] = ids.length ? await M(route).find({ _id: { $in: ids } }, { items: 1 }).lean() : [];
		for (const d of docs) items.set(String(d._id), d.items || []);
	}
	let balance = previous;
	const rows: any[] = [{ particulars: 'Opening Balance', balance: previous, _style: 'subtotal' }];
	const debitLabel = kind === 'customer' ? 'Debit' : 'Debit';
	for (const l of lines) {
		const d = r2(l.debit);
		const cr = r2(l.credit);
		balance = r2(balance + sign * (d - cr));
		rows.push({
			date: l.date,
			code: l.voucherNo || '',
			_link: link(SOURCE_ROUTE[l.sourceType], l.sourceId),
			particulars: [SOURCE_LABELS[l.sourceType] || '', l.note].filter(Boolean).join(' · '),
			debit: d,
			credit: cr,
			balance,
		});
		for (const it of items.get(String(l.sourceId)) || [])
			rows.push({ particulars: `${it.productName || 'Item'} — ${r3(it.quantity)} × ${r2(it.price)}`, debit: null, credit: null, balance: null, amount: r2(it.total), _style: 'sub' });
	}
	const t = sum(rows.filter(r => r._style !== 'sub'), ['debit', 'credit']);
	const name = (await namesOf('traders', [trader])).get(trader) || '';
	return {
		subtitle: name,
		columns: [DATE, CODE(), text('particulars', 'Particulars'), money('debit', debitLabel), money('credit', 'Credit'), money('balance', 'Balance')],
		rows,
		totals: { ...t, balance },
		notes: [kind === 'customer' ? 'A positive balance is what the customer owes; a negative one is their advance.' : 'A positive balance is what you owe the supplier; a negative one is your advance.'],
	};
};

/** Each trader's opening, movement and closing between two days (Receivable / Payable Report). */
const traderMovement = async (c: Ctx, kind: 'customer' | 'supplier'): Promise<Out> => {
	const sign = kind === 'customer' ? 1 : -1;
	const traders: any[] = await M('traders').find({ kind }, { name: 1, traderCode: 1, contactNo: 1 }).sort({ name: 1 }).lean();
	const ids = traders.map(t => t._id);
	const before = c.from ? await journalSums({ trader: { $in: ids }, date: { $lt: c.from } }, '$trader') : new Map();
	const during = await journalSums({ trader: { $in: ids }, ...inRange(c) }, '$trader');
	const zero = c.check('includeZero');
	const advance = c.check('includeAdvance');
	const rows = traders
		.map(t => {
			const b = before.get(String(t._id)) || { d: 0, c: 0 };
			const m = during.get(String(t._id)) || { d: 0, c: 0 };
			const opening = r2(sign * (b.d - b.c));
			const add = r2(kind === 'customer' ? m.d : m.c);
			const less = r2(kind === 'customer' ? m.c : m.d);
			return { code: t.traderCode || '', name: t.name, contactNo: t.contactNo || '', opening, add, less, closing: r2(opening + add - less) };
		})
		.filter(r => (zero || Math.abs(r.closing) >= 0.005 || r.add || r.less) && (advance || r.closing >= 0));
	return {
		columns: [
			text('code', 'Code'),
			text('name', kind === 'customer' ? 'Customer' : 'Supplier'),
			text('contactNo', 'Contact No'),
			money('opening', 'Opening'),
			money('add', kind === 'customer' ? 'Sale / Debit' : 'Purchase / Credit'),
			money('less', kind === 'customer' ? 'Received / Credit' : 'Paid / Debit'),
			money('closing', 'Closing'),
		],
		rows,
		totals: sum(rows, ['opening', 'add', 'less', 'closing']),
	};
};

/** Every trader's balance today (Customer / Supplier Ledger): due on one side, advance on the other. */
const traderLedger = async (c: Ctx, kind: 'customer' | 'supplier'): Promise<Out> => {
	const match: any = { kind };
	if (kind === 'customer' && c.id('customerGroup')) match.customerGroup = oid(c.id('customerGroup') as string);
	const traders: any[] = await M('traders').find(match, { name: 1, traderCode: 1, contactNo: 1, balance: 1, address: 1 }).sort({ name: 1 }).lean();
	const zero = c.check('includeZero');
	const advance = c.check('includeAdvance', true);
	const rows = traders
		.map(t => ({ code: t.traderCode || '', name: t.name, contactNo: t.contactNo || '', address: t.address || '', due: r2(Math.max(t.balance || 0, 0)), advance: r2(Math.max(-(t.balance || 0), 0)) }))
		.filter(r => (zero || r.due || r.advance) && (advance || !r.advance));
	return {
		columns: [text('code', 'Code'), text('name', kind === 'customer' ? 'Customer' : 'Supplier'), text('contactNo', 'Contact No'), text('address', 'Address'), money('due', 'Due'), money('advance', 'Advance')],
		rows,
		totals: sum(rows, ['due', 'advance']),
	};
};

/** What is still due on each trader's documents, by how old the document is (as of today). */
const aged = async (c: Ctx, kind: 'customer' | 'supplier'): Promise<Out> => {
	const route = kind === 'customer' ? 'sales' : 'purchases';
	const who = kind === 'customer' ? '$customer' : '$supplier';
	const now = Date.now();
	const docs = await M(route).aggregate([
		{ $match: { due: { $gt: 0.004 } } },
		{ $project: { trader: who, due: 1, age: { $divide: [{ $subtract: [new Date(now), '$date'] }, DAY] } } },
		{
			$group: {
				_id: '$trader',
				a: { $sum: { $cond: [{ $lte: ['$age', 30] }, '$due', 0] } },
				b: { $sum: { $cond: [{ $and: [{ $gt: ['$age', 30] }, { $lte: ['$age', 60] }] }, '$due', 0] } },
				c: { $sum: { $cond: [{ $and: [{ $gt: ['$age', 60] }, { $lte: ['$age', 90] }] }, '$due', 0] } },
				d: { $sum: { $cond: [{ $gt: ['$age', 90] }, '$due', 0] } },
			},
		},
	]);
	const names = await namesOf('traders', docs.map((d: any) => d._id));
	const rows = docs
		.map((d: any) => ({ name: names.get(String(d._id)) || '—', a: r2(d.a), b: r2(d.b), c: r2(d.c), d: r2(d.d), total: r2(d.a + d.b + d.c + d.d) }))
		.sort((x: any, y: any) => y.total - x.total);
	return {
		subtitle: `As on ${new Date(now).toISOString().slice(0, 10)}`,
		columns: [text('name', kind === 'customer' ? 'Customer' : 'Supplier'), money('a', '0–30 days', 'Days overdue'), money('b', '31–60 days', 'Days overdue'), money('c', '61–90 days', 'Days overdue'), money('d', '90+ days', 'Days overdue'), money('total', 'Total')],
		rows,
		totals: sum(rows, ['a', 'b', 'c', 'd', 'total']),
		notes: [`Ages are counted from each ${kind === 'customer' ? 'sale' : 'purchase'}’s date. Payments taken on account (not against a slip) are not in these columns.`],
	};
};

// ── Sales ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const saleMatch = (c: Ctx) => ({ ...inRange(c), ...(c.id('trader') && { customer: oid(c.id('trader') as string) }) });

/** The items of sales in range, one row each (with the sale's customer, warehouse and representative). */
const saleItems = async (c: Ctx, extra: any = {}) =>
	M('sales').aggregate([
		{ $match: { ...saleMatch(c), ...extra } },
		{ $unwind: '$items' },
		...(c.id('product') ? [{ $match: { 'items.product': oid(c.id('product') as string) } }] : []),
		{
			$project: {
				date: 1,
				code: 1,
				customer: 1,
				warehouse: 1,
				salesRepresentative: 1,
				product: '$items.product',
				productName: '$items.productName',
				quantity: '$items.quantity',
				price: '$items.price',
				discount: '$items.discount',
				total: '$items.total',
				cost: { $multiply: [{ $ifNull: ['$items.unitCost', 0] }, { $ifNull: ['$items.quantity', 0] }] },
			},
		},
	]);

/** Rows grouped by `key`, summing quantity, amount and cost. */
const grouped = (list: any[], key: (r: any) => string, label: (r: any) => any) => {
	const by = new Map<string, any>();
	for (const r of list) {
		const k = key(r);
		const g = by.get(k) || { ...label(r), quantity: 0, amount: 0, cost: 0 };
		g.quantity = r3(g.quantity + (r.quantity || 0));
		g.amount = r2(g.amount + (r.total || 0));
		g.cost = r2(g.cost + (r.cost || 0));
		by.set(k, g);
	}
	return [...by.values()].map(g => ({ ...g, profit: r2(g.amount - g.cost) }));
};

const categoryFilter = async (c: Ctx) => {
	const category = c.id('category');
	if (!category) return null;
	const products: any[] = await M('products').find({ category: oid(category) }, { _id: 1 }).lean();
	return new Set(products.map(p => String(p._id)));
};

// ── Financial ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Every account with its balance from the journal up to `until` (or all of it). */
const balances = async (until: Date | null) => {
	const accounts: any[] = await M('accounts').find({}, { name: 1, type: 1, group: 1, accountNumber: 1 }).sort({ name: 1 }).lean();
	const sums = await journalSums(until ? { date: { $lt: until } } : {});
	return accounts.map(a => {
		const s = sums.get(String(a._id)) || { d: 0, c: 0 };
		return { ...a, d: s.d, c: s.c, balance: r2(natural(a.type, s.d, s.c)) };
	});
};

const GROUP_LABELS: Record<string, string> = {
	cash: 'Cash',
	bank: 'Bank',
	mobile_bank: 'Mobile Banking',
	receivable: 'Receivable',
	equipment: 'Fixed Assets',
	inventory: 'Stock',
	payable: 'Payable',
	tax: 'Tax',
	equity: 'Equity',
	sales: 'Sales',
	income: 'Income',
	revenue: 'Revenue',
	expense: 'Expense',
	purchase: 'Purchase',
	cost_of_sales: 'Cost of Sales',
	inventory_expense: 'Stock Expense',
};

/** Heading + one row per account + a subtotal, for a list of accounts (skips zero balances). */
const section = (title: string, list: any[], valueKey = 'amount') => {
	const shown = list.filter(a => Math.abs(a.balance) >= 0.005);
	const total = r2(shown.reduce((s, a) => s + a.balance, 0));
	return {
		total,
		rows: [
			{ particulars: title, _style: 'heading' },
			...shown.map(a => ({ particulars: a.name, group: GROUP_LABELS[a.group] || '', [valueKey]: a.balance, _indent: 1 })),
			{ particulars: `Total ${title}`, [valueKey]: total, _style: 'subtotal' },
		],
	};
};

const cashAccounts = async (c: Ctx) => {
	const one = c.id('account');
	return M('accounts')
		.find(one ? { _id: oid(one) } : { group: { $in: ['cash', 'bank', 'mobile_bank'] } }, { name: 1, type: 1, group: 1 })
		.sort({ name: 1 })
		.lean() as Promise<any[]>;
};

// ── Stock ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const stockMatch = (c: Ctx) => ({ ...(c.id('product') && { product: oid(c.id('product') as string) }), ...(c.id('warehouse') && { warehouse: oid(c.id('warehouse') as string) }) });

// ── The reports ──────────────────────────────────────────────────────────────────────────────────────────────────────

const DEFS: Record<string, Def> = {
	'customer-statement': { filters: [F.range(true), { ...F.customer(), required: true }], run: c => traderStatement(c, 'customer', false) },
	'customer-detail-statement': { filters: [F.range(true), { ...F.customer(), required: true }], run: c => traderStatement(c, 'customer', true) },
	'supplier-statement': { filters: [F.range(true), { ...F.supplier(), required: true }], run: c => traderStatement(c, 'supplier', false) },
	'supplier-detail-statement': { filters: [F.range(true), { ...F.supplier(), required: true }], run: c => traderStatement(c, 'supplier', true) },

	'customer-collection': {
		filters: [F.range(true), F.check('dueOnly', 'Is due collection?')],
		run: async c => {
			const rows: any[] = [];
			const payments: any[] = await M('trader-payments')
				.find({ direction: 'received', ...inRange(c) })
				.sort({ date: 1 })
				.lean();
			const names = await namesOf('traders', payments.map(p => p.trader));
			const accounts = await namesOf('accounts', payments.map(p => p.account));
			for (const p of payments)
				rows.push({ date: p.date, code: p.code || '', _link: link('trader-payments', p._id), name: names.get(String(p.trader)) || '', method: accounts.get(String(p.account)) || '', against: p.against === 'slip' ? 'Against slip' : 'On account', amount: r2(p.amount) });
			if (!c.check('dueOnly')) {
				const sales: any[] = await M('sales').find({ ...inRange(c), paidAmount: { $gt: 0 } }, { date: 1, code: 1, customer: 1, payments: 1 }).lean();
				const sn = await namesOf('traders', sales.map(s => s.customer));
				for (const s of sales)
					for (const p of s.payments || [])
						if (p.amount > 0) rows.push({ date: s.date, code: s.code || '', _link: link('sales', s._id), name: sn.get(String(s.customer)) || 'Walk-in customer', method: p.methodName || '', against: 'At sale', amount: r2(p.amount) });
				rows.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
			}
			return { columns: [DATE, CODE(), text('name', 'Customer'), text('method', 'Received in'), text('against', 'Against'), money('amount', 'Amount')], rows, totals: sum(rows, ['amount']) };
		},
	},
	'aged-receivable': { filters: [], run: c => aged(c, 'customer') },
	'aged-payable': { filters: [], run: c => aged(c, 'supplier') },
	'customer-ledger': {
		filters: [{ key: 'customerGroup', kind: 'choice', label: 'Customer Group', of: 'customer-groups' }, F.check('includeZero', 'Include zero balance?'), F.check('includeAdvance', 'Include advance balance?', true)],
		run: c => traderLedger(c, 'customer'),
	},
	'supplier-ledger': { filters: [F.check('includeZero', 'Include zero balance?'), F.check('includeAdvance', 'Include advance balance?', true)], run: c => traderLedger(c, 'supplier') },
	receivable: { filters: [F.range(true), F.check('includeZero', 'Include zero balance?'), F.check('includeAdvance', 'Include advance balance?')], run: c => traderMovement(c, 'customer') },
	payable: { filters: [F.range(true), F.check('includeZero', 'Include zero balance?'), F.check('includeAdvance', 'Include advance balance?')], run: c => traderMovement(c, 'supplier') },
	'top-customers': {
		filters: [F.range(true)],
		run: async c => {
			const list = await M('sales').aggregate([
				{ $match: { ...inRange(c), customer: { $ne: null } } },
				{ $group: { _id: '$customer', count: { $sum: 1 }, amount: { $sum: '$netReceivable' }, paid: { $sum: '$paidAmount' }, due: { $sum: '$due' } } },
				{ $sort: { amount: -1 } },
				{ $limit: 100 },
			]);
			const names = await namesOf('traders', list.map((r: any) => r._id));
			const rows = list.map((r: any, i: number) => ({ rank: i + 1, name: names.get(String(r._id)) || '', count: r.count, amount: r2(r.amount), paid: r2(r.paid), due: r2(r.due) }));
			return { columns: [qty('rank', 'SL'), text('name', 'Customer'), qty('count', 'Sales'), money('amount', 'Amount'), money('paid', 'Paid'), money('due', 'Due')], rows, totals: sum(rows, ['count', 'amount', 'paid', 'due']) };
		},
	},

	'sales-register': {
		filters: [F.range(true), F.customer(), F.check('showTax', 'Want to show tax in sale register?', true), F.check('showDue', 'Want to show due amount in sale register?', true), F.check('showNote', 'Want to show narration in sales register?')],
		run: async c => {
			const sales: any[] = await M('sales').find(saleMatch(c)).sort({ date: 1, _id: 1 }).limit(5000).lean();
			const names = await namesOf('traders', sales.map(s => s.customer));
			const rows = sales.map(s => {
				const paid = { cash: 0, bank: 0, mobile: 0 } as Record<string, number>;
				for (const p of s.payments || []) paid[p.paymentType === 'bank' ? 'bank' : p.paymentType === 'mobile' ? 'mobile' : 'cash'] += Number(p.amount) || 0;
				return {
					date: s.date,
					code: s.code || '',
					_link: link('sales', s._id),
					name: names.get(String(s.customer)) || 'Walk-in customer',
					contactNo: s.contactNo || '',
					tax: r2(s.taxAmount),
					amount: r2(s.netReceivable),
					due: r2(s.due),
					cash: r2(paid.cash),
					bank: r2(paid.bank),
					mobile: r2(paid.mobile),
					note: s.note || '',
				};
			});
			const columns: Column[] = [DATE, CODE('Slip No'), text('name', 'Customer Name'), text('contactNo', 'Contact No')];
			if (c.check('showTax', true)) columns.push(money('tax', 'Tax'));
			columns.push(money('amount', 'Amount'));
			if (c.check('showDue', true)) columns.push(money('due', 'Due Amount'));
			columns.push(money('cash', 'Cash', 'Paid Amount'), money('bank', 'Bank', 'Paid Amount'), money('mobile', 'M.Banking', 'Paid Amount'));
			if (c.check('showNote')) columns.push(text('note', 'Narration'));
			return { columns, rows, totals: sum(rows, ['tax', 'amount', 'due', 'cash', 'bank', 'mobile']) };
		},
	},
	'month-to-date-sales': {
		filters: [{ key: 'month', kind: 'month', label: 'Month', required: true }],
		run: async c => {
			const fmt = `${c.tz <= 0 ? '+' : '-'}${String(Math.floor(Math.abs(c.tz) / 60)).padStart(2, '0')}${String(Math.abs(c.tz) % 60).padStart(2, '0')}`;
			const list = await M('sales').aggregate([
				{ $match: inRange(c) },
				{ $group: { _id: { $dateToString: { date: '$date', format: '%Y-%m-%d', timezone: fmt } }, count: { $sum: 1 }, amount: { $sum: '$netReceivable' }, paid: { $sum: '$paidAmount' }, due: { $sum: '$due' } } },
				{ $sort: { _id: 1 } },
			]);
			let running = 0;
			const rows = list.map((r: any) => {
				running = r2(running + r.amount);
				return { day: r._id, count: r.count, amount: r2(r.amount), paid: r2(r.paid), due: r2(r.due), running };
			});
			return { columns: [text('day', 'Date'), qty('count', 'Sales'), money('amount', 'Amount'), money('paid', 'Paid'), money('due', 'Due'), money('running', 'Month to date')], rows, totals: { ...sum(rows, ['count', 'amount', 'paid', 'due']), running } };
		},
	},
	'sale-wise-profit-loss': {
		filters: [F.range(true), F.customer()],
		run: async c => {
			const sales: any[] = await M('sales').find(saleMatch(c)).sort({ date: 1, _id: 1 }).limit(5000).lean();
			const names = await namesOf('traders', sales.map(s => s.customer));
			const rows = sales.map(s => {
				const amount = r2((s.netReceivable || 0) - (s.taxAmount || 0) - (s.shippingCharge || 0));
				const cost = r2(s.costOfGoods);
				return { date: s.date, code: s.code || '', _link: link('sales', s._id), name: names.get(String(s.customer)) || 'Walk-in customer', amount, cost, profit: r2(amount - cost), margin: amount ? r2(((amount - cost) / amount) * 100) : 0 };
			});
			const t = sum(rows, ['amount', 'cost', 'profit']);
			return {
				columns: [DATE, CODE('Slip No'), text('name', 'Customer'), money('amount', 'Sale (net of tax)'), money('cost', 'Cost'), money('profit', 'Profit'), { key: 'margin', label: 'Margin %', kind: 'percent' }],
				rows,
				totals: { ...t, margin: t.amount ? r2((t.profit / t.amount) * 100) : 0 },
			};
		},
	},
	'product-wise-sales': {
		filters: [F.range(true), F.product(), F.customer()],
		run: async c => {
			const list: any[] = await saleItems(c);
			const names = await namesOf('traders', list.map(r => r.customer));
			const rows = list
				.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
				.map(r => ({ date: r.date, code: r.code || '', _link: link('sales', r._id), name: names.get(String(r.customer)) || 'Walk-in customer', product: r.productName || '', quantity: r3(r.quantity), price: r2(r.price), discount: r2(r.discount), total: r2(r.total) }));
			return { columns: [DATE, CODE('Slip No'), text('name', 'Customer'), text('product', 'Item'), qty('quantity', 'Qty'), money('price', 'Price'), money('discount', 'Discount'), money('total', 'Total')], rows, totals: sum(rows, ['quantity', 'discount', 'total']) };
		},
	},
	'representative-wise-sales': {
		filters: [
			F.range(true),
			{ key: 'groupBy', kind: 'choice', label: 'Group by', options: [{ value: 'representative', label: 'Representative' }, { value: 'item', label: 'Item' }] },
		],
		run: async c => {
			const list: any[] = await saleItems(c);
			const reps = await namesOf('sales-representatives', list.map(r => r.salesRepresentative));
			const repName = (r: any) => reps.get(String(r.salesRepresentative)) || 'No representative';
			if (c.q.groupBy === 'item') {
				const rows = grouped(list, r => `${r.salesRepresentative}|${r.product}`, r => ({ rep: repName(r), product: r.productName || '' })).sort((a, b) => a.rep.localeCompare(b.rep) || b.amount - a.amount);
				return { columns: [text('rep', 'Representative'), text('product', 'Item'), qty('quantity', 'Qty'), money('amount', 'Amount')], rows, totals: sum(rows, ['quantity', 'amount']) };
			}
			const rows = grouped(list, r => String(r.salesRepresentative), r => ({ rep: repName(r) })).sort((a, b) => b.amount - a.amount);
			return { columns: [text('rep', 'Representative'), qty('quantity', 'Qty'), money('amount', 'Amount')], rows, totals: sum(rows, ['quantity', 'amount']) };
		},
	},
	'supplier-wise-sales': {
		filters: [F.range(true), { ...F.supplier(), required: true }],
		run: async c => {
			const supplier = c.id('trader') as string;
			const bought = await M('purchases').distinct('items.product', { supplier: oid(supplier) });
			const keep = new Set(bought.map(String));
			const list: any[] = (await saleItems({ ...c, id: k => (k === 'trader' ? null : c.id(k)) })).filter((r: any) => keep.has(String(r.product)));
			const rows = grouped(list, r => String(r.product), r => ({ product: r.productName || '' })).sort((a, b) => b.amount - a.amount);
			const name = (await namesOf('traders', [supplier])).get(supplier) || '';
			return { subtitle: name, columns: [text('product', 'Item'), qty('quantity', 'Qty sold'), money('amount', 'Amount'), money('cost', 'Cost'), money('profit', 'Profit')], rows, totals: sum(rows, ['quantity', 'amount', 'cost', 'profit']), notes: ['Items you have bought from this supplier at least once.'] };
		},
	},
	'product-sale-summary': {
		filters: [F.range(true), F.category()],
		run: async c => {
			const only = await categoryFilter(c);
			const list: any[] = (await saleItems(c)).filter((r: any) => !only || only.has(String(r.product)));
			const rows = grouped(list, r => String(r.product), r => ({ product: r.productName || '' })).sort((a, b) => b.amount - a.amount);
			return { columns: [text('product', 'Item'), qty('quantity', 'Qty'), money('amount', 'Amount'), money('cost', 'Cost'), money('profit', 'Profit')], rows, totals: sum(rows, ['quantity', 'amount', 'cost', 'profit']) };
		},
	},
	'warehouse-wise-product-sale-summary': {
		filters: [F.range(true)],
		run: async c => {
			const list: any[] = await saleItems(c);
			const houses = await namesOf('warehouses', list.map(r => r.warehouse));
			const rows = grouped(list, r => `${r.warehouse}|${r.product}`, r => ({ warehouse: houses.get(String(r.warehouse)) || 'No warehouse', product: r.productName || '' })).sort((a, b) => a.warehouse.localeCompare(b.warehouse) || b.amount - a.amount);
			return { columns: [text('warehouse', 'Warehouse'), text('product', 'Item'), qty('quantity', 'Qty'), money('amount', 'Amount')], rows, totals: sum(rows, ['quantity', 'amount']) };
		},
	},
	'customer-wise-product-profit': {
		filters: [F.range(true), F.customer()],
		run: async c => {
			const list: any[] = await saleItems(c);
			const names = await namesOf('traders', list.map(r => r.customer));
			const rows = grouped(list, r => `${r.customer}|${r.product}`, r => ({ name: names.get(String(r.customer)) || 'Walk-in customer', product: r.productName || '' })).sort((a, b) => a.name.localeCompare(b.name) || b.profit - a.profit);
			return { columns: [text('name', 'Customer'), text('product', 'Item'), qty('quantity', 'Qty'), money('amount', 'Sale'), money('cost', 'Cost'), money('profit', 'Profit')], rows, totals: sum(rows, ['quantity', 'amount', 'cost', 'profit']) };
		},
	},
	'top-sold-products': {
		filters: [F.range(true)],
		run: async c => {
			const rows = grouped(await saleItems(c), r => String(r.product), r => ({ product: r.productName || '' }))
				.sort((a, b) => b.quantity - a.quantity)
				.slice(0, 100)
				.map((r, i) => ({ rank: i + 1, ...r }));
			return { columns: [qty('rank', 'SL'), text('product', 'Item'), qty('quantity', 'Qty sold'), money('amount', 'Amount')], rows, totals: sum(rows, ['quantity', 'amount']) };
		},
	},
	discount: {
		filters: [F.range(true), F.customer()],
		run: async c => {
			const sales: any[] = await M('sales').find(saleMatch(c)).sort({ date: 1 }).lean();
			const names = await namesOf('traders', sales.map(s => s.customer));
			const rows = sales
				.map(s => {
					const items = r2((s.items || []).reduce((t: number, i: any) => t + (Number(i.discount) || 0), 0));
					const invoice = r2(s.discountType === 'percent' ? ((s.subtotal || 0) * (s.discount || 0)) / 100 : s.discount);
					const round = r2(s.roundUpDiscount);
					return { date: s.date, code: s.code || '', _link: link('sales', s._id), name: names.get(String(s.customer)) || 'Walk-in customer', items, invoice, round, total: r2(items + invoice + round) };
				})
				.filter(r => r.total);
			return { columns: [DATE, CODE('Slip No'), text('name', 'Customer'), money('items', 'Item discount'), money('invoice', 'Invoice discount'), money('round', 'Round-up'), money('total', 'Total discount')], rows, totals: sum(rows, ['items', 'invoice', 'round', 'total']) };
		},
	},

	'purchase-register': {
		filters: [F.range(true), F.supplier(), F.check('showTax', 'Want to show tax in purchase register?', true), F.check('showDue', 'Want to show due amount in purchase register?', true)],
		run: async c => {
			const docs: any[] = await M('purchases')
				.find({ ...inRange(c), ...(c.id('trader') && { supplier: oid(c.id('trader') as string) }) })
				.sort({ date: 1, _id: 1 })
				.limit(5000)
				.lean();
			const names = await namesOf('traders', docs.map(d => d.supplier));
			const rows = docs.map(d => ({ date: d.date, code: d.code || '', _link: link('purchases', d._id), name: names.get(String(d.supplier)) || '', invoice: d.supplierInvoiceNo || '', tax: r2(d.taxAmount), amount: r2(d.netPayable), paid: r2(d.paidAmount), due: r2(d.due) }));
			const columns: Column[] = [DATE, CODE('Slip No'), text('name', 'Supplier'), text('invoice', 'Supplier Invoice No')];
			if (c.check('showTax', true)) columns.push(money('tax', 'Tax'));
			columns.push(money('amount', 'Amount'), money('paid', 'Paid'));
			if (c.check('showDue', true)) columns.push(money('due', 'Due'));
			return { columns, rows, totals: sum(rows, ['tax', 'amount', 'paid', 'due']) };
		},
	},
	'supplier-wise-purchase': {
		filters: [F.range(true), F.supplier()],
		run: async c => {
			const list = await M('purchases').aggregate([
				{ $match: { ...inRange(c), ...(c.id('trader') && { supplier: oid(c.id('trader') as string) }) } },
				{ $group: { _id: '$supplier', count: { $sum: 1 }, amount: { $sum: '$netPayable' }, paid: { $sum: '$paidAmount' }, due: { $sum: '$due' } } },
				{ $sort: { amount: -1 } },
			]);
			const names = await namesOf('traders', list.map((r: any) => r._id));
			const rows = list.map((r: any) => ({ name: names.get(String(r._id)) || '', count: r.count, amount: r2(r.amount), paid: r2(r.paid), due: r2(r.due) }));
			return { columns: [text('name', 'Supplier'), qty('count', 'Purchases'), money('amount', 'Amount'), money('paid', 'Paid'), money('due', 'Due')], rows, totals: sum(rows, ['count', 'amount', 'paid', 'due']) };
		},
	},
	'product-wise-purchase': {
		filters: [F.range(true), F.product()],
		run: async c => {
			const list: any[] = await M('purchases').aggregate([
				{ $match: inRange(c) },
				{ $unwind: '$items' },
				...(c.id('product') ? [{ $match: { 'items.product': oid(c.id('product') as string) } }] : []),
				{ $sort: { date: 1 } },
			]);
			const names = await namesOf('traders', list.map(r => r.supplier));
			const rows = list.map(r => ({ date: r.date, code: r.code || '', _link: link('purchases', r._id), name: names.get(String(r.supplier)) || '', product: r.items.productName || '', quantity: r3(r.items.quantity), price: r2(r.items.price), total: r2(r.items.total) }));
			return { columns: [DATE, CODE('Slip No'), text('name', 'Supplier'), text('product', 'Item'), qty('quantity', 'Qty'), money('price', 'Price'), money('total', 'Total')], rows, totals: sum(rows, ['quantity', 'total']) };
		},
	},

	'profit-loss': {
		filters: [F.range(true)],
		run: async c => {
			const accounts: any[] = await M('accounts').find({ type: { $in: ['income', 'expense'] } }, { name: 1, type: 1, group: 1 }).sort({ name: 1 }).lean();
			const sums = await journalSums({ account: { $in: accounts.map(a => a._id) }, ...inRange(c) });
			const list = accounts.map(a => {
				const s = sums.get(String(a._id)) || { d: 0, c: 0 };
				return { ...a, balance: r2(natural(a.type, s.d, s.c)) };
			});
			const income = section('Income', list.filter(a => a.type === 'income'));
			const cos = section('Cost of Sales', list.filter(a => a.type === 'expense' && ['cost_of_sales', 'purchase', 'inventory_expense'].includes(a.group)));
			const gross = r2(income.total - cos.total);
			const exp = section('Expenses', list.filter(a => a.type === 'expense' && !['cost_of_sales', 'purchase', 'inventory_expense'].includes(a.group)));
			const net = r2(gross - exp.total);
			return {
				columns: [text('particulars', 'Particulars'), money('amount', 'Amount')],
				rows: [...income.rows, ...cos.rows, { particulars: gross >= 0 ? 'Gross Profit' : 'Gross Loss', amount: gross, _style: 'total' }, ...exp.rows, { particulars: net >= 0 ? 'Net Profit' : 'Net Loss', amount: net, _style: 'total' }],
				totals: null,
			};
		},
	},
	'todays-transactions': {
		filters: [F.range(true)],
		run: async c => {
			const lines: any[] = await M('journal').find(inRange(c)).sort({ date: 1, voucherNo: 1, _id: 1 }).limit(5000).lean();
			const accounts = await namesOf('accounts', lines.map(l => l.account));
			const traders = await namesOf('traders', lines.map(l => l.trader));
			const rows = lines.map(l => ({ date: l.date, code: l.voucherNo || '', _link: link(SOURCE_ROUTE[l.sourceType], l.sourceId), type: SOURCE_LABELS[l.sourceType] || '', account: accounts.get(String(l.account)) || '', particulars: [traders.get(String(l.trader)), l.note].filter(Boolean).join(' · '), debit: r2(l.debit), credit: r2(l.credit) }));
			return { columns: [DATE, CODE(), text('type', 'Type'), text('account', 'Account'), text('particulars', 'Particulars'), money('debit', 'Debit'), money('credit', 'Credit')], rows, totals: sum(rows, ['debit', 'credit']) };
		},
	},
	'cash-book': {
		filters: [F.range(true), { key: 'account', kind: 'account', label: 'Account', where: { group_in: 'cash,bank,mobile_bank' } }],
		run: async c => {
			const accounts = await cashAccounts(c);
			const ids = accounts.map(a => a._id);
			const name = new Map(accounts.map(a => [String(a._id), a.name]));
			const before = c.from ? await journalSums({ account: { $in: ids }, date: { $lt: c.from } }) : new Map();
			let balance = r2([...before.values()].reduce((s, b) => s + b.d - b.c, 0));
			const rows: any[] = [{ particulars: 'Opening Balance', balance, _style: 'subtotal' }];
			const lines: any[] = await M('journal').find({ account: { $in: ids }, ...inRange(c) }).sort({ date: 1, _id: 1 }).limit(5000).lean();
			const traders = await namesOf('traders', lines.map(l => l.trader));
			for (const l of lines) {
				balance = r2(balance + (l.debit || 0) - (l.credit || 0));
				rows.push({ date: l.date, code: l.voucherNo || '', _link: link(SOURCE_ROUTE[l.sourceType], l.sourceId), account: name.get(String(l.account)) || '', particulars: [SOURCE_LABELS[l.sourceType], traders.get(String(l.trader)), l.note].filter(Boolean).join(' · '), received: r2(l.debit), paid: r2(l.credit), balance });
			}
			const t = sum(rows, ['received', 'paid']);
			return { columns: [DATE, CODE(), text('account', 'Account'), text('particulars', 'Particulars'), money('received', 'Received'), money('paid', 'Paid'), money('balance', 'Balance')], rows, totals: { ...t, balance } };
		},
	},
	'day-closing': {
		filters: [F.date('Date')],
		run: async c => {
			const accounts = await cashAccounts(c);
			const ids = accounts.map(a => a._id);
			const dayFrom = c.until ? new Date(c.until.getTime() - DAY) : null;
			const before = dayFrom ? await journalSums({ account: { $in: ids }, date: { $lt: dayFrom } }) : new Map();
			const during = dayFrom ? await journalSums({ account: { $in: ids }, date: { $gte: dayFrom, $lt: c.until } }) : new Map();
			const rows = accounts.map(a => {
				const b = before.get(String(a._id)) || { d: 0, c: 0 };
				const m = during.get(String(a._id)) || { d: 0, c: 0 };
				const opening = r2(b.d - b.c);
				return { account: a.name, group: GROUP_LABELS[a.group] || '', opening, received: r2(m.d), paid: r2(m.c), closing: r2(opening + m.d - m.c) };
			});
			return { columns: [text('account', 'Account'), text('group', 'Type'), money('opening', 'Opening'), money('received', 'Received'), money('paid', 'Paid'), money('closing', 'Closing')], rows, totals: sum(rows, ['opening', 'received', 'paid', 'closing']) };
		},
	},
	'cashier-wise-cash-summary': {
		filters: [F.date('Date')],
		run: async c => {
			const dayFrom = c.until ? new Date(c.until.getTime() - DAY) : null;
			const accounts = await cashAccounts(c);
			const lines = await M('journal').aggregate([
				{ $match: { account: { $in: accounts.map(a => a._id) }, ...(dayFrom && { date: { $gte: dayFrom, $lt: c.until } }) } },
				{ $group: { _id: { a: '$account', s: '$sourceType' }, d: { $sum: '$debit' }, c: { $sum: '$credit' } } },
			]);
			const name = new Map(accounts.map(a => [String(a._id), a.name]));
			const rows = lines
				.map((l: any) => ({ account: name.get(String(l._id.a)) || '', type: SOURCE_LABELS[l._id.s] || l._id.s || '', received: r2(l.d), paid: r2(l.c), net: r2(l.d - l.c) }))
				.sort((a: any, b: any) => a.account.localeCompare(b.account) || a.type.localeCompare(b.type));
			return {
				columns: [text('account', 'Cash / Bank'), text('type', 'From'), money('received', 'Received'), money('paid', 'Paid'), money('net', 'Net')],
				rows,
				totals: sum(rows, ['received', 'paid', 'net']),
				notes: ['Mint doesn’t yet record which cashier made each entry, so every cashier is shown together, by account and kind of entry.'],
			};
		},
	},
	'balance-sheet': {
		filters: [F.date('Balance On')],
		run: async c => {
			const all = await balances(c.until);
			const assets = section('Assets', all.filter(a => a.type === 'asset'));
			// Equity is a group of credit-side accounts in DiziCashier's chart (Owners Equity, Opening Stock …).
			const isEquity = (a: any) => a.type === 'equity' || a.group === 'equity';
			const liabilities = section('Liabilities', all.filter(a => a.type === 'liability' && !isEquity(a)));
			const equityList = all.filter(isEquity);
			const profit = r2(all.filter(a => a.type === 'income').reduce((s, a) => s + a.balance, 0) - all.filter(a => a.type === 'expense').reduce((s, a) => s + a.balance, 0));
			const equity = section('Equity', [...equityList, { name: 'Profit / Loss (to date)', group: 'equity', balance: profit }]);
			const right = r2(liabilities.total + equity.total);
			return {
				columns: [text('particulars', 'Particulars'), text('group', 'Group'), money('amount', 'Amount')],
				rows: [...assets.rows.slice(0, -1), { particulars: 'Total Assets', amount: assets.total, _style: 'total' }, ...liabilities.rows, ...equity.rows, { particulars: 'Total Liabilities & Equity', amount: right, _style: 'total' }],
				totals: null,
				notes: Math.abs(assets.total - right) >= 0.01 ? [`The two sides differ by ${r2(assets.total - right)} — check vouchers that don’t balance.`] : [],
			};
		},
	},
	'trial-balance': {
		filters: [F.date('Balance On')],
		run: async c => {
			const all = await balances(c.until);
			const rows = all
				.map(a => {
					const net = r2(a.d - a.c);
					return { account: a.name, type: a.type ? a.type[0].toUpperCase() + a.type.slice(1) : '', group: GROUP_LABELS[a.group] || '', debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 };
				})
				.filter(r => r.debit || r.credit);
			const t = sum(rows, ['debit', 'credit']);
			return { columns: [text('account', 'Account'), text('type', 'Type'), text('group', 'Group'), money('debit', 'Debit'), money('credit', 'Credit')], rows, totals: t, notes: Math.abs(t.debit - t.credit) >= 0.01 ? ['Debits and credits differ — the books don’t balance.'] : [] };
		},
	},

	'expense-detail': {
		filters: [F.range(true), { key: 'account', kind: 'account', label: 'Expense heads', where: { type: 'expense' } }, F.check('byCostCentre', 'Cost centre wise?')],
		run: async c => {
			const list: any[] = await M('expenses').aggregate([
				{ $match: inRange(c) },
				{ $unwind: '$items' },
				...(c.id('account') ? [{ $match: { 'items.account': oid(c.id('account') as string) } }] : []),
				{ $sort: { date: 1, _id: 1 } },
			]);
			const accounts = await namesOf('accounts', list.map(r => r.payFrom));
			const centres = await namesOf('cost-centres', list.map(r => r.costCentre));
			let rows = list.map(r => ({ date: r.date, code: r.code || '', _link: link('expenses', r._id), head: r.items.accountName || '', payFrom: accounts.get(String(r.payFrom)) || '', centre: centres.get(String(r.costCentre)) || '', note: r.items.note || r.note || '', amount: r2(r.items.amount) }));
			const columns: Column[] = [DATE, CODE(), text('head', 'Expense head'), text('payFrom', 'Paid from')];
			if (c.check('byCostCentre')) {
				columns.push(text('centre', 'Cost centre'));
				rows = rows.sort((a, b) => a.centre.localeCompare(b.centre));
			}
			columns.push(text('note', 'Note'), money('amount', 'Amount'));
			return { columns, rows, totals: sum(rows, ['amount']) };
		},
	},
	'expense-summary': {
		filters: [F.range(true), F.check('byCostCentre', 'Cost centre wise?')],
		run: async c => {
			const byCentre = c.check('byCostCentre');
			const list = await M('expenses').aggregate([
				{ $match: inRange(c) },
				{ $unwind: '$items' },
				{ $group: { _id: { a: '$items.account', ...(byCentre && { c: '$costCentre' }) }, head: { $first: '$items.accountName' }, amount: { $sum: '$items.amount' }, count: { $sum: 1 } } },
			]);
			const centres = await namesOf('cost-centres', list.map((r: any) => r._id.c));
			const total = list.reduce((s: number, r: any) => s + (r.amount || 0), 0);
			const rows = list
				.map((r: any) => ({ centre: centres.get(String(r._id.c)) || 'No cost centre', head: r.head || '', count: r.count, amount: r2(r.amount), share: total ? r2((r.amount / total) * 100) : 0 }))
				.sort((a: any, b: any) => (byCentre ? a.centre.localeCompare(b.centre) : 0) || b.amount - a.amount);
			const columns: Column[] = [...(byCentre ? [text('centre', 'Cost centre')] : []), text('head', 'Expense head'), qty('count', 'Entries'), money('amount', 'Amount'), { key: 'share', label: 'Share %', kind: 'percent' }];
			return { columns, rows, totals: { ...sum(rows, ['count', 'amount']), share: rows.length ? 100 : 0 } };
		},
	},

	stock: {
		filters: [F.category(), F.check('includeZero', 'Include zero stock?')],
		run: async c => {
			const match: any = { kind: { $ne: 'service' } };
			if (c.id('category')) match.category = oid(c.id('category') as string);
			const products: any[] = await M('products').find(match, { name: 1, sku: 1, category: 1, unit: 1, inStock: 1, avgCost: 1, sellingPrice: 1 }).sort({ name: 1 }).lean();
			const cats = await namesOf('product-categories', products.map(p => p.category));
			const units = await namesOf('units', products.map(p => p.unit));
			const rows = products
				.filter(p => c.check('includeZero') || Math.abs(p.inStock || 0) > 0.0005)
				.map(p => ({ product: p.name, sku: p.sku || '', category: cats.get(String(p.category)) || '', unit: units.get(String(p.unit)) || '', inStock: r3(p.inStock), avgCost: r2(p.avgCost), value: r2((p.inStock || 0) * (p.avgCost || 0)), sellingPrice: r2(p.sellingPrice), saleValue: r2((p.inStock || 0) * (p.sellingPrice || 0)) }));
			return {
				columns: [text('product', 'Item'), text('sku', 'SKU'), text('category', 'Category'), text('unit', 'Unit'), qty('inStock', 'In stock'), money('avgCost', 'Avg cost'), money('value', 'Stock value'), money('sellingPrice', 'Selling price'), money('saleValue', 'Sale value')],
				rows,
				totals: sum(rows, ['inStock', 'value', 'saleValue']),
			};
		},
	},
	'stock-batch': {
		filters: [F.category(), F.check('includeZero', 'Include zero stock?')],
		run: async c => {
			const only = await categoryFilter(c);
			const stocks: any[] = await M('stocks').find({}, { product: 1, productName: 1, warehouse: 1, inHand: 1, avgCost: 1, stockValue: 1 }).lean();
			const houses = await namesOf('warehouses', stocks.map(s => s.warehouse));
			const rows = stocks
				.filter(s => (!only || only.has(String(s.product))) && (c.check('includeZero') || Math.abs(s.inHand || 0) > 0.0005))
				.map(s => ({ product: s.productName || '', warehouse: houses.get(String(s.warehouse)) || '', inHand: r3(s.inHand), avgCost: r2(s.avgCost), value: r2(s.stockValue ?? (s.inHand || 0) * (s.avgCost || 0)) }))
				.sort((a, b) => a.product.localeCompare(b.product) || a.warehouse.localeCompare(b.warehouse));
			return { columns: [text('product', 'Item'), text('warehouse', 'Warehouse'), qty('inHand', 'In hand'), money('avgCost', 'Avg cost'), money('value', 'Value')], rows, totals: sum(rows, ['inHand', 'value']), notes: ['Mint keeps stock by warehouse rather than by batch, so each warehouse’s stock is a line.'] };
		},
	},
	'stock-product-summary': {
		filters: [F.range(true), F.category(), F.check('includeZero', 'Include zero stock?')],
		run: async c => {
			const only = await categoryFilter(c);
			const group = (match: any) =>
				M('stock-moves').aggregate([
					{ $match: match },
					{ $group: { _id: '$product', inQ: { $sum: { $cond: [{ $gt: ['$quantity', 0] }, '$quantity', 0] } }, outQ: { $sum: { $cond: [{ $lt: ['$quantity', 0] }, { $multiply: ['$quantity', -1] }, 0] } }, q: { $sum: '$quantity' }, v: { $sum: '$value' } } },
				]);
			const [before, during] = await Promise.all([c.from ? group({ date: { $lt: c.from } }) : Promise.resolve([]), group(inRange(c))]);
			const b = new Map(before.map((r: any) => [String(r._id), r]));
			const d = new Map(during.map((r: any) => [String(r._id), r]));
			const ids = [...new Set([...b.keys(), ...d.keys()])].filter(id => !only || only.has(id));
			const names = await namesOf('products', ids);
			const rows = ids
				.map(id => {
					const o: any = b.get(id) || {};
					const m: any = d.get(id) || {};
					const opening = r3(o.q);
					return { product: names.get(id) || '', opening, in: r3(m.inQ), out: r3(m.outQ), closing: r3(opening + (m.q || 0)), value: r2((o.v || 0) + (m.v || 0)) };
				})
				.filter(r => c.check('includeZero') || r.opening || r.in || r.out || r.closing)
				.sort((x, y) => x.product.localeCompare(y.product));
			return { columns: [text('product', 'Item'), qty('opening', 'Opening'), qty('in', 'In'), qty('out', 'Out'), qty('closing', 'Closing'), money('value', 'Closing value')], rows, totals: sum(rows, ['opening', 'in', 'out', 'closing', 'value']) };
		},
	},
	'stock-transactions': {
		filters: [F.range(true), F.product()],
		run: async c => {
			const moves: any[] = await M('stock-moves').find({ ...inRange(c), ...stockMatch(c) }).sort({ date: 1, _id: 1 }).limit(5000).lean();
			const products = await namesOf('products', moves.map(m => m.product));
			const houses = await namesOf('warehouses', moves.map(m => m.warehouse));
			const rows = moves.map(m => ({ date: m.date, code: m.voucherNo || '', _link: link(STOCK_ROUTE[m.sourceType], m.sourceId), type: STOCK_LABELS[m.sourceType] || m.sourceType || '', product: products.get(String(m.product)) || '', warehouse: houses.get(String(m.warehouse)) || '', in: m.quantity > 0 ? r3(m.quantity) : 0, out: m.quantity < 0 ? r3(-m.quantity) : 0, unitCost: r2(m.unitCost), value: r2(m.value) }));
			return { columns: [DATE, CODE(), text('type', 'Type'), text('product', 'Item'), text('warehouse', 'Warehouse'), qty('in', 'In'), qty('out', 'Out'), money('unitCost', 'Unit cost'), money('value', 'Value')], rows, totals: sum(rows, ['in', 'out', 'value']) };
		},
	},
	'stock-transfers': {
		filters: [F.range(true), F.product()],
		run: async c => {
			const list: any[] = await M('stock-transfers').aggregate([
				{ $match: inRange(c) },
				{ $unwind: '$items' },
				...(c.id('product') ? [{ $match: { 'items.product': oid(c.id('product') as string) } }] : []),
				{ $sort: { date: 1 } },
			]);
			const houses = await namesOf('warehouses', list.flatMap(r => [r.fromWarehouse, r.toWarehouse]));
			const rows = list.map(r => ({ date: r.date, code: r.code || '', _link: link('stock-transfers', r._id), from: houses.get(String(r.fromWarehouse)) || '', to: houses.get(String(r.toWarehouse)) || '', product: r.items.productName || '', quantity: r3(r.items.quantity) }));
			return { columns: [DATE, CODE(), text('from', 'From'), text('to', 'To'), text('product', 'Item'), qty('quantity', 'Qty')], rows, totals: sum(rows, ['quantity']) };
		},
	},

	'tax-computation': {
		filters: [F.range(true)],
		run: async c => {
			const [s] = await M('sales').aggregate([{ $match: inRange(c) }, { $group: { _id: null, tax: { $sum: '$taxAmount' }, base: { $sum: '$subtotal' }, n: { $sum: 1 } } }]);
			const [p] = await M('purchases').aggregate([{ $match: inRange(c) }, { $group: { _id: null, tax: { $sum: '$taxAmount' }, base: { $sum: '$subtotal' }, n: { $sum: 1 } } }]);
			const collected = r2(s?.tax);
			const paid = r2(p?.tax);
			return {
				columns: [text('particulars', 'Particulars'), qty('count', 'Documents'), money('base', 'Taxable amount'), money('amount', 'Tax')],
				rows: [
					{ particulars: 'Tax collected on sales', count: s?.n || 0, base: r2(s?.base), amount: collected },
					{ particulars: 'Tax paid on purchases', count: p?.n || 0, base: r2(p?.base), amount: paid },
					{ particulars: collected - paid >= 0 ? 'Tax payable' : 'Tax refundable', amount: r2(collected - paid), _style: 'total' },
				],
				totals: null,
			};
		},
	},
};

// ── Running a report ─────────────────────────────────────────────────────────────────────────────────────────────────

export const reportList = () =>
	ACCOUNTING_REPORTS.filter(r => DEFS[r.key]).map(r => ({ ...r, filters: DEFS[r.key].filters }));

export const runReport = async (key: string, q: Record<string, any>) => {
	const meta = ACCOUNTING_REPORTS.find(r => r.key === key);
	const def = DEFS[key];
	if (!meta || !def) throw Object.assign(new Error('There’s no such report'), { status: 404 });
	const tz = Number.isFinite(Number(q.tz)) ? Number(q.tz) : 0;
	let fromDay: string | null = isDay(q.from) ? q.from : null;
	let toDay: string | null = isDay(q.to) ? q.to : null;
	if (q.month && /^\d{4}-\d{2}$/.test(q.month)) {
		const [y, m] = q.month.split('-').map(Number);
		fromDay = `${q.month}-01`;
		toDay = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
	}
	for (const f of def.filters) {
		if (!f.required) continue;
		const missing = f.kind === 'range' ? !fromDay || !toDay : f.kind === 'date' ? !isDay(q.on) : f.kind === 'month' ? !fromDay : f.kind === 'check' ? false : !isId(String(q[f.key] || ''));
		if (missing) throw Object.assign(new Error(`${f.label} is required`), { status: 400 });
	}
	const ctx: Ctx = {
		q,
		tz,
		from: fromDay ? dayStart(fromDay, tz) : null,
		to: toDay ? new Date(dayStart(toDay, tz).getTime() + DAY) : null,
		until: isDay(q.on) ? new Date(dayStart(q.on, tz).getTime() + DAY) : null,
		check: (k, on = false) => (q[k] === undefined ? on : yes(q[k])),
		id: k => (isId(String(q[k] || '')) ? String(q[k]) : null),
	};
	const out = await def.run(ctx);
	return {
		key,
		title: meta.title,
		group: meta.group,
		from: fromDay,
		to: toDay,
		on: isDay(q.on) ? q.on : null,
		...out,
		totals: out.totals ?? null,
		notes: out.notes || [],
	};
};

export const accountingReportsRouter = () => {
	const router = express.Router();
	router.use(async (req: any, res: any, next: any) => {
		if (!isAccountingProject(req.project)) return res.status(404).json({ message: 'Only accounting projects have these reports' });
		await syncDynamicModels();
		next();
	});
	router.get('/', (_req: any, res: any) => res.status(200).json({ reports: reportList() }));
	router.get('/:key', async (req: any, res: any) => {
		try {
			const [report, settings, org]: any = await Promise.all([
				runReport(String(req.params.key), req.query || {}),
				M('accounting-settings').findOne({}, { currency: 1 }).lean(),
				M('organization-info').findOne({}, { name: 1, address: 1, contactNo: 1 }).lean(),
			]);
			res.status(200).json({ ...report, currency: settings?.currency || '৳', company: { name: org?.name || req.project?.name || '', address: org?.address || '', contactNo: org?.contactNo || '' } });
		} catch (e: any) {
			res.status(e?.status || 500).json({ message: e?.message || 'The report couldn’t load' });
		}
	});
	return router;
};
