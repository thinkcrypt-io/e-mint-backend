import mongoose from 'mongoose';
import { compiledByRoute, nextCode, routeOfModel, syncDynamicModels } from '../dynamicModels.function.js';
import { isAccountingProject } from '../accountingPanel.function.js';
import { BooksError, JOURNAL_SOURCE, Kind, Level, MOVE_SOURCE, Move, Posting, applyMove, postingFor, r2, Ctx, SystemKey } from './posting.js';
import { chequeClosed, chequeRules, chequesOf, checkVoucher, keepClosedCheques, rowsRules, transferRules, VOUCHER_RULES, voucherKind } from './transactions.js';

/**
 * The accounting engine (docs/accounting D3, D4; WORK_ORDERS AC-03). Runs beside Linked Relationships in the generic
 * create / update / delete / copy controllers of an accounting project's books: before the save it checks the
 * document posts (an unbalanced voucher, selling stock that isn't there → 400, nothing saved); after it, it takes the
 * document's earlier journal lines and stock moves back, writes the new ones, updates stock levels at weighted average
 * cost, writes the fields it owns on the document (status, cost of goods) and recomputes the balances it touched
 * (accounts, customers / suppliers, products' stock, a slip paid against). If writing fails, what it had is put back
 * and the controller puts the record back.
 *
 * Models are found by their blueprint route in the project (`compiledByRoute`), so the engine is off for a project
 * that lacks the books' core models.
 */

/** Which document each blueprint route is. */
export const KIND_BY_ROUTE: Record<string, Kind> = {
	sales: 'sale',
	'sale-returns': 'sale_return',
	'product-returns': 'product_return',
	exchanges: 'exchange',
	purchases: 'purchase',
	'purchase-returns': 'purchase_return',
	'trader-payments': 'payment',
	expenses: 'expense',
	incomes: 'income',
	transfers: 'transfer',
	vouchers: 'voucher',
	cheques: 'cheque',
	'stock-adjustments': 'stock_adjustment',
	'stock-transfers': 'stock_transfer',
	productions: 'production',
	products: 'product_opening',
	traders: 'trader_opening',
	accounts: 'account_opening',
};

const CORE = ['journal', 'stock-moves', 'stocks', 'accounts', 'products', 'traders', 'payment-methods', 'warehouses'] as const;

type Books = { M: (route: string) => mongoose.Model<any>; has: (route: string) => boolean };

const booksOf = async (): Promise<Books | null> => {
	await syncDynamicModels();
	if (!CORE.every(r => compiledByRoute(r))) return null;
	return {
		M: route => {
			const Model = compiledByRoute(route);
			if (!Model) throw new Error(`The books’ ${route} model is missing`);
			return Model as mongoose.Model<any>;
		},
		has: route => !!compiledByRoute(route),
	};
};

const sid = (v: any) => (v && typeof v === 'object' && v._id ? String(v._id) : v ? String(v) : '');
const isId = (v: any) => mongoose.Types.ObjectId.isValid(sid(v)) && /^[a-f0-9]{24}$/i.test(sid(v));
const oid = (v: any) => new mongoose.Types.ObjectId(sid(v));
const uniq = (xs: any[]) => [...new Set(xs.map(sid).filter(isId))];

/** Product ids a document's line lists (or the product itself, for its opening stock). */
const productsIn = (kind: Kind, doc: any) => {
	if (kind === 'product_opening') return uniq([doc._id]);
	const lists = ['items', 'returnItems', 'newItems', 'rawItems', 'finishedItems'].flatMap(k => (Array.isArray(doc?.[k]) ? doc[k] : []));
	return uniq(lists.map((r: any) => r?.product));
};

/** Settings switches the engine obeys. Unset means allowed (the seeded settings leave them unset). */
const settingsOf = async (books: Books) => {
	const s: any = books.has('accounting-settings') ? await books.M('accounting-settings').findOne({}).lean() : null;
	return {
		allowNegativeStock: s?.inventory?.allowNegativeStock !== false,
		// Settings › Account › Allow negative account balance: off unless switched on, as in DiziCashier and HK (C12).
		allowNegativeBalance: s?.account?.allowNegativeBalance === true,
		// Settings › Return / Exchange (HK parity C5): both on unless switched off.
		exchangeTax: s?.returns?.exchangeTax !== false,
		exchangeKeepDiscount: s?.returns?.exchangeKeepDiscount !== false,
	};
};

/** The lookups a posting reads, with stock levels as they stood before this document (its own moves taken out). */
const contextFor = async (books: Books, kind: Kind, doc: any, sourceId: string): Promise<Ctx> => {
	const [accounts, methods, warehouses, settings]: any[] = await Promise.all([
		books.M('accounts').find({ systemKey: { $nin: [null, ''] } }, { systemKey: 1 }).lean(),
		books.M('payment-methods').find({}, { depositTo: 1, charge: 1 }).lean(),
		books.M('warehouses').find({}, { isDefault: 1 }).sort({ isDefault: -1, createdAt: 1 }).lean(),
		settingsOf(books),
	]);
	const bySystem = new Map<string, string>(accounts.map((a: any) => [a.systemKey, String(a._id)]));
	const byMethod = new Map<string, string>(methods.filter((m: any) => m.depositTo).map((m: any) => [String(m._id), sid(m.depositTo)]));
	const chargeOf = new Map<string, number>(methods.map((m: any) => [String(m._id), Number(m.charge) || 0]));
	const ids = productsIn(kind, doc);
	const [products, stocks, own]: any[] = await Promise.all([
		ids.length ? books.M('products').find({ _id: { $in: ids.map(oid) } }, { kind: 1, name: 1, buyingPrice: 1 }).lean() : [],
		ids.length ? books.M('stocks').find({ product: { $in: ids.map(oid) } }, { product: 1, warehouse: 1, inHand: 1, avgCost: 1 }).lean() : [],
		books.M('stock-moves').find({ sourceId }).lean(),
	]);
	const productMap = new Map<string, any>(products.map((p: any) => [String(p._id), p]));
	const levels = new Map<string, Level>(stocks.map((s: any) => [`${sid(s.product)}@${sid(s.warehouse)}`, { inHand: Number(s.inHand) || 0, avgCost: Number(s.avgCost) || 0 }]));
	const stocked = new Set<string>(stocks.map((s: any) => sid(s.product)));
	// Before an edit is written, this document's own earlier moves still count in the levels: take them out.
	for (const m of [...own].reverse()) {
		const k = `${sid(m.product)}@${sid(m.warehouse)}`;
		if (levels.has(k)) levels.set(k, applyMove(levels.get(k)!, -Number(m.quantity), Number(m.unitCost) || 0));
	}
	let saleCosts: Map<string, number> | null = null;
	if (kind === 'sale_return' && isId(doc.sale) && books.has('sales')) {
		const sale: any = await books.M('sales').findById(sid(doc.sale), { items: 1 }).lean();
		saleCosts = new Map((sale?.items || []).filter((it: any) => it?.product && Number(it.unitCost) > 0).map((it: any) => [String(it.product), Number(it.unitCost)]));
	}
	return {
		acct: (key: SystemKey) => {
			const a = bySystem.get(key);
			if (!a) throw new BooksError(`The chart of accounts has no ${key.replace(/_/g, ' ')} account`, 'books_chart');
			return a;
		},
		methodAccount: (id: any) => byMethod.get(sid(id)),
		methodCharge: (id: any) => chargeOf.get(sid(id)) || 0,
		product: (id: any) => productMap.get(sid(id)),
		// A product with no stock record anywhere has had nothing posted yet: its stock isn't refused (C14).
		level: (p, w) => levels.get(`${p}@${w}`) || { inHand: 0, avgCost: 0, ...(!stocked.has(p) && { known: false }) },
		saleCost: (_sale, product) => saleCosts?.get(product),
		defaultWarehouse: warehouses[0] ? String(warehouses[0]._id) : '',
		allowNegativeStock: settings.allowNegativeStock,
		exchangeTax: settings.exchangeTax,
		exchangeKeepDiscount: settings.exchangeKeepDiscount,
	};
};

/** Applies moves to the product × warehouse stock records, in order. */
const applyMoves = async (books: Books, moves: Move[]) => {
	if (!moves.length) return;
	const Stock = books.M('stocks');
	const ids = uniq(moves.map(m => m.product));
	const products: any[] = await books.M('products').find({ _id: { $in: ids.map(oid) } }, { name: 1, barcode: 1 }).lean();
	const names = new Map(products.map(p => [String(p._id), p]));
	for (const m of moves) {
		if (!isId(m.product) || !isId(m.warehouse)) continue;
		const cur: any = await Stock.findOne({ product: oid(m.product), warehouse: oid(m.warehouse) }).lean();
		const next = applyMove({ inHand: Number(cur?.inHand) || 0, avgCost: Number(cur?.avgCost) || 0 }, Number(m.quantity), Number(m.unitCost) || 0);
		const p = names.get(sid(m.product));
		const set = { inHand: next.inHand, avgCost: next.avgCost, stockValue: r2(next.inHand * next.avgCost), productName: p?.name || '', barcode: p?.barcode || '' };
		if (cur) await Stock.updateOne({ _id: cur._id }, { $set: set });
		else await Stock.create({ product: oid(m.product), warehouse: oid(m.warehouse), ...set });
	}
};

/** Recomputes the balances a posting touched: accounts, customers / suppliers, products' stock, slips paid against. */
const refresh = async (books: Books, touched: { accounts: string[]; traders: string[]; products: string[] }) => {
	const J = books.M('journal');
	if (touched.accounts.length) {
		const accounts: any[] = await books.M('accounts').find({ _id: { $in: touched.accounts.map(oid) } }, { type: 1 }).lean();
		const sums: any[] = await J.aggregate([{ $match: { account: { $in: touched.accounts.map(oid) } } }, { $group: { _id: '$account', d: { $sum: '$debit' }, c: { $sum: '$credit' } } }]);
		const by = new Map(sums.map(s => [String(s._id), s]));
		for (const a of accounts) {
			const s = by.get(String(a._id));
			const net = (Number(s?.d) || 0) - (Number(s?.c) || 0);
			await books.M('accounts').collection.updateOne({ _id: a._id }, { $set: { balance: r2(a.type === 'asset' || a.type === 'expense' ? net : -net) } });
		}
	}
	if (touched.traders.length) {
		const keys: any[] = await books.M('accounts').find({ systemKey: { $in: ['accounts_receivable', 'accounts_payable'] } }, { _id: 1 }).lean();
		const traders: any[] = await books.M('traders').find({ _id: { $in: touched.traders.map(oid) } }, { kind: 1 }).lean();
		const sums: any[] = await J.aggregate([
			{ $match: { trader: { $in: touched.traders.map(oid) }, account: { $in: keys.map(k => k._id) } } },
			{ $group: { _id: '$trader', d: { $sum: '$debit' }, c: { $sum: '$credit' }, last: { $max: '$date' } } },
		]);
		const by = new Map(sums.map(s => [String(s._id), s]));
		for (const t of traders) {
			const s = by.get(String(t._id));
			const net = (Number(s?.d) || 0) - (Number(s?.c) || 0);
			// A customer's balance is what they owe; a supplier's, what is owed to them.
			await books.M('traders').collection.updateOne({ _id: t._id }, { $set: { balance: r2(t.kind === 'supplier' ? -net : net), ...(s?.last && { lastTradingDate: s.last }) } });
		}
	}
	if (touched.products.length) {
		const stocks: any[] = await books.M('stocks').find({ product: { $in: touched.products.map(oid) } }, { product: 1, inHand: 1, avgCost: 1 }).lean();
		for (const p of touched.products) {
			const mine = stocks.filter(s => sid(s.product) === p);
			const qty = mine.reduce((n, s) => n + (Number(s.inHand) || 0), 0);
			const value = mine.reduce((n, s) => n + (Number(s.inHand) || 0) * (Number(s.avgCost) || 0), 0);
			await books.M('products').collection.updateOne({ _id: oid(p) }, { $set: { inStock: Math.round(qty * 10000) / 10000, avgCost: qty > 0 ? Math.round((value / qty) * 10000) / 10000 : 0 } });
		}
	}
};

/** A slip's money received / paid later (payments against it), due and status, from its payments. */
const refreshSlips = async (books: Books, sales: string[], purchases: string[]) => {
	if (!books.has('trader-payments')) return;
	const P = books.M('trader-payments');
	const run = async (route: string, field: 'sale' | 'purchase', later: string, net: string, ids: string[]) => {
		if (!ids.length || !books.has(route)) return;
		const Slip = books.M(route);
		for (const id of ids) {
			const slip: any = await Slip.findById(id).lean();
			if (!slip) continue;
			const pays: any[] = await P.find({ [field]: oid(id), against: 'slip' }, { amount: 1 }).lean();
			const paidLater = r2(pays.reduce((n, p) => n + (Number(p.amount) || 0), 0));
			const paid = r2((Number(slip.paidAmount) || 0) + paidLater);
			const due = r2((Number(slip[net]) || 0) - paid);
			await Slip.collection.updateOne({ _id: slip._id }, { $set: { [later]: paidLater, due, status: due <= 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid' } });
		}
	};
	await run('sales', 'sale', 'receivedLater', 'netReceivable', sales);
	await run('purchases', 'purchase', 'paidLater', 'netPayable', purchases);
};

/** Takes a document's earlier posting back and writes the new one (none for a delete). */
const repost = async (books: Books, Model: mongoose.Model<any>, kind: Kind, sourceId: string, doc: any | null, before: any | null) => {
	const J = books.M('journal');
	const SM = books.M('stock-moves');
	const oldLines: any[] = await J.find({ sourceId }).lean();
	const oldMoves: any[] = await SM.find({ sourceId }).sort({ _id: 1 }).lean();
	const undoOld = oldMoves.map(m => ({ product: sid(m.product), warehouse: sid(m.warehouse), quantity: -Number(m.quantity), unitCost: Number(m.unitCost) || 0 })).reverse();
	await applyMoves(books, undoOld);
	await J.deleteMany({ sourceId });
	await SM.deleteMany({ sourceId });

	let posting: Posting | null = null;
	let applied = false;
	try {
		if (doc) {
			const ctx = await contextFor(books, kind, doc, sourceId);
			posting = postingFor(kind, doc, ctx);
			// A cheque posts on its encash (deposit) date.
			const date = (kind === 'cheque' ? doc.encashDate : doc.date) || doc.openingDate || doc.createdAt || new Date();
			const voucherNo = doc.code || '';
			if (posting.lines.length) await J.insertMany(posting.lines.map(l => ({ ...l, date, voucherNo, sourceType: JOURNAL_SOURCE[kind], sourceId })));
			await applyMoves(books, posting.moves);
			applied = true;
			if (posting.moves.length)
				await SM.insertMany(posting.moves.map(m => ({ ...m, value: r2(m.quantity * m.unitCost), date, voucherNo, sourceType: MOVE_SOURCE[kind], sourceId })));
			if (Object.keys(posting.patch).length) await Model.collection.updateOne({ _id: doc._id }, { $set: posting.patch });
			for (const p of posting.products) if (isId(p.id)) await books.M('products').collection.updateOne({ _id: oid(p.id) }, { $set: p.set });
		}
	} catch (e) {
		// Put back what the document had posted.
		await J.deleteMany({ sourceId });
		await SM.deleteMany({ sourceId });
		if (applied && posting) await applyMoves(books, posting.moves.map(m => ({ ...m, quantity: -m.quantity })).reverse());
		if (oldLines.length) await J.collection.insertMany(oldLines);
		if (oldMoves.length) await SM.collection.insertMany(oldMoves);
		await applyMoves(books, undoOld.map(m => ({ ...m, quantity: -m.quantity })).reverse());
		throw e;
	}

	const lines = [...oldLines, ...(posting?.lines || [])];
	const moves = [...oldMoves, ...(posting?.moves || [])];
	await refresh(books, {
		accounts: uniq(lines.map(l => l.account)),
		traders: uniq(lines.map(l => l.trader)),
		products: uniq([...moves.map(m => m.product), ...(posting?.products || []).map(p => p.id)]),
	});
	await syncCheques(books, kind, doc, sourceId);
	if (kind === 'payment') {
		const docs = [before, doc].filter(Boolean);
		await refreshSlips(books, uniq(docs.map(d => d.sale)), uniq(docs.map(d => d.purchase)));
	}
	return posting;
};

/** The cheque kinds: documents whose cheque rows the books keep (HK parity C15). */
const CHEQUE_SOURCES: Kind[] = ['sale', 'purchase', 'payment'];
const traderOf = (kind: Kind, doc: any) => (kind === 'sale' ? doc?.customer : kind === 'purchase' ? doc?.supplier : doc?.trader);
/** The cheques model, once upgradeBooks has given it its source fields (before that the books keep no cheque rows). */
const chequeModel = (books: Books) => {
	if (!books.has('cheques')) return null;
	const C = books.M('cheques');
	return C.schema.path('source') ? C : null;
};

/**
 * Keeps the Clearing Cheque rows of one sale / purchase / payment in step with it (HK's syncCheques): a new cheque no.
 * opens a row, an open row follows its amount and customer / supplier, an open row whose cheque is gone is removed.
 * Cleared and cancelled rows are left alone (the engine refuses edits that would change them).
 */
const syncCheques = async (books: Books, kind: Kind, doc: any | null, sourceId: string) => {
	if (!CHEQUE_SOURCES.includes(kind)) return;
	const C = chequeModel(books);
	if (!C) return;
	const want = doc ? chequesOf(kind as any, doc) : [];
	const have: any[] = await C.find({ source: sourceId }).lean();
	const trader = sid(traderOf(kind, doc));
	const received = kind === 'sale' || (kind === 'payment' && doc?.direction !== 'given');
	for (const c of want) {
		const found = have.find(h => String(h.chequeNo) === c.chequeNo);
		if (found) {
			if (!chequeClosed(found.status) && (r2(found.amount) !== c.amount || sid(found.trader) !== trader))
				await C.updateOne({ _id: found._id }, { $set: { amount: c.amount, ...(isId(trader) && { trader: oid(trader) }) } });
			continue;
		}
		if (!isId(trader)) continue;
		await C.create({
			trader: oid(trader),
			direction: received ? 'received' : 'issued',
			chequeNo: c.chequeNo,
			amount: c.amount,
			status: 'open',
			issueDate: doc.chequeDate || doc.date || new Date(),
			sourceType: kind,
			source: sourceId,
			sourceCode: doc.code || '',
			...(kind === 'payment' && { payment: oid(sourceId) }),
		});
	}
	for (const h of have) if (!chequeClosed(h.status) && !want.some(w => w.chequeNo === String(h.chequeNo))) await C.deleteOne({ _id: h._id });
};

/** Accounts by id, for the rules. */
const accountsById = async (books: Books, ids: any[]) => {
	const list = uniq(ids);
	const found: any[] = list.length ? await books.M('accounts').find({ _id: { $in: list.map(oid) } }).lean() : [];
	return new Map<string, any>(found.map(a => [String(a._id), a]));
};

/**
 * HK parity C15 (transactions.ts): the money screens' rules before a save, and the fields the books set — a voucher
 * without a cash / bank side drops its account, a cash-out's charge from its percent, a cleared cheque's encash date.
 */
const transactionRules = async (books: Books, kind: Kind, action: 'create' | 'update', before: any, after: any, sourceId: string) => {
	const set: Record<string, any> = {};
	if (kind === 'voucher') {
		const k = voucherKind(after?.voucherType);
		const side = k ? VOUCHER_RULES[k].side : undefined;
		const by = await accountsById(books, [...(Array.isArray(after?.lines) ? after.lines : []).map((l: any) => l?.account), side ? after?.account : null]);
		checkVoucher(after, side && isId(after?.account) ? by.get(sid(after.account)) || null : null, by);
		if (!side && sid(after?.account)) set.account = null;
	}
	if (kind === 'transfer') {
		const by = await accountsById(books, [after?.fromAccount, after?.toAccount]);
		const r = transferRules(after, by.get(sid(after?.fromAccount)) || null, by.get(sid(after?.toAccount)) || null);
		set.charge = r.charge;
		if (books.M('transfers').schema.path('chargePercent')) set.chargePercent = r.chargePercent;
	}
	if (kind === 'expense' || kind === 'income') {
		const key = kind === 'expense' ? 'payFrom' : 'depositTo';
		const by = await accountsById(books, [after?.[key], ...(Array.isArray(after?.items) ? after.items : []).map((r: any) => r?.account)]);
		rowsRules(kind, after, by.get(sid(after?.[key])) || null, by);
	}
	if (kind === 'cheque') {
		const bank = isId(after?.bankAccount) ? (await accountsById(books, [after.bankAccount])).get(sid(after.bankAccount)) || null : null;
		chequeRules(action === 'create' ? null : before, after, bank);
		if (after?.status === 'cleared' && before?.status !== 'cleared' && !after?.encashDate) set.encashDate = new Date();
	}
	if (CHEQUE_SOURCES.includes(kind) && chequeModel(books)) {
		const cheques = chequesOf(kind as any, after);
		if (cheques.length && !isId(traderOf(kind, after)))
			throw new BooksError(`Choose the ${kind === 'purchase' ? 'supplier' : 'customer'}: a cheque is cleared or bounced against them.`, 'cheque_rule');
		if (action === 'update') {
			const closed: any[] = await chequeModel(books)!.find({ source: sourceId, status: { $in: ['cleared', 'bounced', 'cancelled'] } }).lean();
			keepClosedCheques(kind as any, after, closed);
		}
	}
	return set;
};

/** Records the books won't let go: system accounts, and anything other documents have posted to. */
const checkDelete = async (books: Books, kind: Kind, doc: any) => {
	const id = sid(doc?._id);
	if (!isId(id)) return;
	if (kind === 'account_opening') {
		if (doc.systemKey) throw new BooksError('This is one of the books’ own accounts; it can’t be deleted', 'books_system_account');
		if (await books.M('journal').exists({ account: oid(id), sourceId: { $ne: id } })) throw new BooksError('This account has transactions; it can’t be deleted', 'books_in_use');
	}
	if (kind === 'cheque' && doc.source)
		throw new BooksError(`This cheque comes from ${doc.sourceCode || 'a sale, purchase or payment'}: remove it there, or cancel it here.`, 'cheque_rule');
	if (kind === 'cheque' && chequeClosed(doc.status)) throw new BooksError('A cleared or cancelled cheque can’t be deleted.', 'cheque_rule');
	if (CHEQUE_SOURCES.includes(kind) && chequeModel(books)) {
		const closed: any = await chequeModel(books)!.findOne({ source: id, status: { $in: ['cleared', 'bounced', 'cancelled'] } }).lean();
		if (closed) throw new BooksError(`Cheque ${closed.chequeNo} on it is already ${closed.status}: it can’t be deleted.`, 'cheque_rule');
	}
	if (kind === 'trader_opening' && (await books.M('journal').exists({ trader: oid(id), sourceId: { $ne: id } })))
		throw new BooksError('This customer / supplier has transactions; they can’t be deleted', 'books_in_use');
	if (kind === 'product_opening' && (await books.M('stock-moves').exists({ product: oid(id), sourceId: { $ne: id } })))
		throw new BooksError('This product has stock movements; it can’t be deleted', 'books_in_use');
};

/** Cash, Bank and Mobile Bank: the accounts "Allow negative account balance" guards. */
export const MONEY_GROUPS = ['cash', 'bank', 'mobile_bank'];
const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * What each account a posting takes money out of: credits less debits, only where that is above zero (money coming in
 * is never refused).
 */
export const takenFrom = (lines: { account: string; debit: number; credit: number }[]) => {
	const out = new Map<string, number>();
	for (const l of lines) out.set(String(l.account), (out.get(String(l.account)) || 0) + (Number(l.credit) || 0) - (Number(l.debit) || 0));
	return new Map([...out].filter(([a, n]) => isId(a) && r2(n) > 0).map(([a, n]) => [a, r2(n)]));
};

/** The refusal for one account, or null: `has` is its balance without this document, `takes` what the posting takes out. */
export const negativeBalance = (name: string, has: number, takes: number) =>
	r2(has - takes) < 0
		? new BooksError(`${name} has ${money(has)}; this takes ${money(takes)}. Negative account balances are turned off in Settings › Account.`, 'books_negative_balance')
		: null;

/**
 * Settings › Account › Allow negative account balance (HK parity C12): refuses a document that takes a Cash, Bank or
 * Mobile Bank account below zero. The balance is the account's journal without this document's own earlier lines
 * (an edit replaces them).
 */
const guardBalances = async (books: Books, lines: Posting['lines'], sourceId: string, allow: boolean) => {
	if (allow) return;
	const taken = takenFrom(lines);
	if (!taken.size) return;
	const accounts: any[] = await books.M('accounts').find({ _id: { $in: [...taken.keys()].map(oid) }, group: { $in: MONEY_GROUPS } }, { name: 1 }).lean();
	if (!accounts.length) return;
	const sums: any[] = await books.M('journal').aggregate([
		{ $match: { account: { $in: accounts.map(a => a._id) }, ...(sourceId ? { sourceId: { $ne: sourceId } } : {}) } },
		{ $group: { _id: '$account', d: { $sum: '$debit' }, c: { $sum: '$credit' } } },
	]);
	const by = new Map(sums.map(s => [String(s._id), r2((Number(s.d) || 0) - (Number(s.c) || 0))]));
	for (const a of accounts) {
		const e = negativeBalance(a.name || 'This account', by.get(String(a._id)) || 0, taken.get(String(a._id)) || 0);
		if (e) throw e;
	}
};

export type BooksPlan = {
	error?: { message: string; code: string };
	apply?: (saved: any) => Promise<Posting | null>;
	/** Fields the books set on the record before it is saved (an account's worked-out group, a sub-account's type). */
	set?: Record<string, any>;
	/** A delete that marks the record inactive instead (a used account keeps its history): the answer's words. */
	deactivate?: string;
	/** The new record's code, when the books number it (a voucher's CP-00001, per kind as DiziCashier numbers them). */
	code?: string;
};

/**
 * For the generic controllers, beside `linkedFor`: null when the record isn't a posting document of an accounting
 * project; `{ error }` when the books refuse it (answer 400, save nothing); else `{ apply }`, called with the saved
 * record (a delete: the deleted one). `apply` throws if writing fails, having put the books back.
 */
/**
 * The seeded chart (seed.ts CHART: Petty Cash, Accounts Receivable, Sales, Cost of Goods Sold…) is pre-built and fixed,
 * as DiziCashier and HK have it (HK_PARITY C16): the engine posts to these by `systemKey`, so one can be renamed but
 * never deleted, retyped, regrouped or unmarked, and no other account can claim a system key.
 */
const FIXED_ON_BUILT_IN = ['systemKey', 'type', 'group', 'parent'];
export const builtInAccountRules = (action: 'create' | 'update' | 'delete', before: any, after: any) => {
	const name = before?.name || 'This account';
	if (action === 'create') {
		if (String(after?.systemKey || '').trim()) throw new BooksError('Built-in accounts come with the books; add your own account without a system key', 'account_built_in');
		return;
	}
	if (!String(before?.systemKey || '').trim()) {
		if (action === 'update' && String(after?.systemKey || '').trim()) throw new BooksError('Only the built-in accounts have a system key', 'account_built_in');
		return;
	}
	if (action === 'delete') throw new BooksError(`${name} is a built-in account and can't be deleted`, 'account_built_in');
	for (const k of FIXED_ON_BUILT_IN)
		if (String(after?.[k] ?? '') !== String(before?.[k] ?? '')) throw new BooksError(`${name} is a built-in account: only its name can change`, 'account_built_in');
	if (after?.isActive === false && before?.isActive !== false) throw new BooksError(`${name} is a built-in account and can't be turned off`, 'account_built_in');
};

/** HK parity C16: which groups each account type has (the chart's tabs and tables). */
export const GROUP_TYPES: Record<string, string[]> = {
	asset: ['cash', 'bank', 'mobile_bank', 'receivable', 'equipment', 'inventory'],
	liability: ['payable', 'tax', 'equity'],
	income: ['sales', 'income', 'revenue'],
	expense: ['expense', 'purchase', 'cost_of_sales', 'inventory_expense'],
};
/** Groups with a cashout charge: the % a mobile bank takes to give cash. */
export const CHARGED_GROUPS = ['mobile_bank'];
/** Fixed once the account exists: its opening balance is posted once, by `account_opening`. */
const LOCKED_ON_ACCOUNTS: [string, string][] = [
	['type', 'Its type'],
	['group', 'Its group'],
	['openingBalance', 'Its opening balance'],
	['openingDate', 'Its opening date'],
];
const words = (g: string) => g.replace(/_/g, ' ');
const blankish = (v: any) => v === undefined || v === null || v === '';
const sameValue = (k: string, a: any, b: any) => {
	if (blankish(a) && blankish(b)) return true;
	if (k === 'openingBalance') return (Number(a) || 0) === (Number(b) || 0);
	if (k === 'openingDate') return !blankish(a) && !blankish(b) && new Date(a).getTime() === new Date(b).getTime();
	return String(a ?? '') === String(b ?? '');
};

/** The group a new account falls in when none was sent: the first of its type's, or from its name for an asset. */
export const groupFor = (type: string, name = '') => {
	if (type === 'asset') return /bkash|nagad|rocket|upay|mobile/i.test(name) ? 'mobile_bank' : /bank/i.test(name) ? 'bank' : 'cash';
	return type === 'liability' ? 'payable' : type === 'income' ? 'income' : 'expense';
};

/**
 * HK parity C16, the rules every route's account save meets (the chart's dialog, the account form, the API):
 * a group that belongs to the type (worked out when none was sent), a sub-account's type and group taken from its
 * parent, a Mobile Bank's cashout charge (0–100, asked on create; cleared on other groups), and type, group and
 * opening balance fixed after create. Returns the fields to set on the record; throws a BooksError to refuse.
 */
export const accountShape = (action: 'create' | 'update', before: any, after: any, opts: { givenGroup: boolean; parent?: any }) => {
	const set: Record<string, any> = {};
	const type = String(after?.type || '');
	if (action === 'create') {
		if (!GROUP_TYPES[type]) throw new BooksError(`An account is an asset, liability, income or expense, not ${type || 'nothing'}.`, 'account_rules');
		if (opts.parent) {
			if (opts.givenGroup && after.group !== opts.parent.group)
				throw new BooksError(`${opts.parent.name} is in another group (${words(opts.parent.group)}); a sub-account stays in its parent’s group.`, 'account_parent');
			set.type = opts.parent.type;
			set.group = opts.parent.group;
		} else if (!opts.givenGroup) set.group = groupFor(type, after?.name);
	} else {
		for (const [k, label] of LOCKED_ON_ACCOUNTS)
			if (!sameValue(k, before?.[k], after?.[k])) throw new BooksError(`${label} can’t change once the account exists.`, 'account_locked');
		if (opts.parent && opts.parent.group !== before?.group)
			throw new BooksError(`${opts.parent.name} is in another group (${words(opts.parent.group)}); a sub-account stays in its parent’s group.`, 'account_parent');
	}
	const t = set.type || type;
	const g = String(set.group || after?.group || '');
	if (!GROUP_TYPES[t]?.includes(g))
		throw new BooksError(`${words(g) || 'No group'} isn’t a${/^[aeiou]/.test(t) ? 'n' : ''} ${t} group. A${/^[aeiou]/.test(t) ? 'n' : ''} ${t} account goes in ${GROUP_TYPES[t].map(words).join(', ')}.`, 'account_rules');
	const charge = after?.cashoutCharge;
	if (CHARGED_GROUPS.includes(g)) {
		if (action === 'create' && blankish(charge)) throw new BooksError('Enter the cashout charge (%): what this mobile bank takes to give cash.', 'account_rules');
		if (!blankish(charge) && !(Number(charge) >= 0 && Number(charge) <= 100)) throw new BooksError('The cashout charge is a percent from 0 to 100.', 'account_rules');
	} else if (!blankish(charge)) set.cashoutCharge = null;
	return set;
};

/** A sub-account's parent, checked: it exists, is active, isn't the account itself or one of its own sub-accounts. */
const parentFor = async (books: Books, action: 'create' | 'update', before: any, after: any) => {
	const p = sid(after?.parent);
	if (!p) return undefined;
	if (action === 'update' && p === sid(before?.parent)) return undefined;
	const self = sid(after?._id);
	if (p === self) throw new BooksError('An account can’t be its own parent.', 'account_parent');
	const A = books.M('accounts');
	const parent: any = isId(p) ? await A.findById(p, { name: 1, type: 1, group: 1, isActive: 1, parent: 1 }).lean() : null;
	if (!parent) throw new BooksError('The parent account doesn’t exist.', 'account_parent');
	if (parent.isActive === false) throw new BooksError(`${parent.name} is inactive and can’t be a parent.`, 'account_parent');
	// Walk up from the parent: meeting this account means the parent sits under it.
	const seen = new Set<string>([p]);
	for (let up = sid(parent.parent); up; ) {
		if (up === self) throw new BooksError(`${parent.name} is a sub-account of this account, so it can’t be its parent.`, 'account_parent');
		if (seen.has(up) || !isId(up)) break;
		seen.add(up);
		up = sid(((await A.findById(up, { parent: 1 }).lean()) as any)?.parent);
	}
	return parent;
};

/** Why an account can't go (it has entries, sub-accounts or payment methods depositing to it), or ''. */
const accountInUse = async (books: Books, doc: any) => {
	const id = sid(doc?._id);
	if (!isId(id)) return '';
	if (await books.M('journal').exists({ account: oid(id), sourceId: { $ne: id } })) return 'it has entries';
	if (await books.M('accounts').exists({ parent: oid(id) })) return 'it has sub-accounts';
	if (books.has('payment-methods') && (await books.M('payment-methods').exists({ depositTo: oid(id) }))) return 'payment methods deposit to it';
	return '';
};

/** A payment method deposits to an active Cash, Bank or Mobile Bank account, with a charge from 0 to 100 %. */
const paymentMethodRules = async (books: Books, after: any) => {
	const charge = after?.charge;
	if (!blankish(charge) && !(Number(charge) >= 0 && Number(charge) <= 100)) throw new BooksError('The charge is a percent from 0 to 100.', 'payment_method_rules');
	const to = sid(after?.depositTo);
	if (!to) return;
	const a: any = isId(to) ? await books.M('accounts').findById(to, { name: 1, group: 1, isActive: 1 }).lean() : null;
	if (!a) throw new BooksError('The Auto Deposit To account doesn’t exist.', 'payment_method_rules');
	if (!MONEY_GROUPS.includes(a.group)) throw new BooksError(`${a.name} isn’t a cash, bank or mobile bank account; a payment method deposits to one.`, 'payment_method_rules');
	if (a.isActive === false) throw new BooksError(`${a.name} is inactive.`, 'payment_method_rules');
};

export const booksFor = async (req: any, Model: mongoose.Model<any>, action: 'create' | 'update' | 'delete', before: any, after: any): Promise<BooksPlan | null> => {
	if (!isAccountingProject(req?.project)) return null;
	const route = routeOfModel(Model);
	const kind = route ? KIND_BY_ROUTE[route] : undefined;
	if (route === 'payment-methods' && action !== 'delete') {
		const books = await booksOf();
		if (!books) return null;
		try {
			await paymentMethodRules(books, after);
		} catch (e: any) {
			if (e instanceof BooksError) return { error: { message: e.message, code: e.code } };
			throw e;
		}
		return {};
	}
	if (!kind) return null;
	const books = await booksOf();
	if (!books) return null;
	const sourceId = sid((after || before)?._id);
	let set: Record<string, any> | undefined;
	try {
		if (route === 'accounts') {
			builtInAccountRules(action, before, after);
			if (action === 'delete') {
				// A used account is marked inactive, not deleted: its history stays in the reports (HK parity C16).
				const why = await accountInUse(books, before);
				if (why) return { deactivate: `Marked inactive: ${why}. Its history stays in the reports.` };
			} else {
				const body = req?.body || {};
				set = accountShape(action, before, after, { givenGroup: !blankish(body.group), parent: await parentFor(books, action, before, after) });
				if (Object.keys(set).length) after = { ...after, ...set };
			}
		}
		if (action === 'delete') await checkDelete(books, kind, before);
		else {
			const more = await transactionRules(books, kind, action, before, after, sourceId);
			if (Object.keys(more).length) {
				set = { ...(set || {}), ...more };
				after = { ...after, ...more };
			}
			const ctx = await contextFor(books, kind, after, sourceId);
			const posting = postingFor(kind, after, ctx);
			await guardBalances(books, posting.lines, sourceId, (await settingsOf(books)).allowNegativeBalance);
		}
	} catch (e: any) {
		if (e instanceof BooksError) return { error: { message: e.message, code: e.code } };
		throw e;
	}
	// Vouchers are numbered per kind: CP-00001, BP-00001 … (HK, DiziCashier).
	const vk = kind === 'voucher' && action === 'create' ? String(after?.voucherType || '') : '';
	const code = (VOUCHER_RULES as any)[vk] ? await nextCode({ name: `Voucher${vk}`, code: { prefix: vk, padding: 5 } }) : undefined;
	return {
		...(set && Object.keys(set).length && { set }),
		...(code && { code }),
		apply: async (saved: any) => {
			const doc = action === 'delete' ? null : typeof saved?.toObject === 'function' ? saved.toObject() : saved;
			return repost(books, Model, kind, sourceId, doc, before);
		},
	};
};

/** A failed `apply`, as the controller's answer. */
export const booksFailure = (res: any, e: any) =>
	e instanceof BooksError ? res.status(400).json({ message: e.message, code: e.code }) : res.status(500).json({ message: e?.message || 'The books could not be written' });

/**
 * Router middleware for bulk changes and imports: refused for an accounting project's posting documents (and the
 * accounts, traders and products whose openings post), which must go through the engine one at a time.
 */
export const booksOneAtATime = (Model: any) => (req: any, res: any, next: any) => {
	if (!isAccountingProject(req?.project)) return next();
	const route = routeOfModel(Model);
	if (route && KIND_BY_ROUTE[route])
		return res.status(400).json({ message: 'Change these one at a time: each one posts to the books.', code: 'books_one_at_a_time' });
	return next();
};
