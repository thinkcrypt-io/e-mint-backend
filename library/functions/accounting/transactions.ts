/**
 * HK parity C15 (docs/accounting/HK_PARITY.md, HP-04): the rules of the money screens, ported from HK
 * (hklifestyle-backend lib/accounting/voucherRules.ts, transactionRules.ts, cheques.ts) onto Mint's blueprint models.
 * Pure functions: the engine (engine.ts) loads the accounts and calls these before a save; a refusal is a BooksError
 * the controller answers 400 with.
 *
 * Vouchers — six kinds of free journal entry (DiziCashier's):
 *   CP Cash Payment / BP Bank Payment: money leaves a cash (CP) or bank / mobile bank (BP) account. Lines are debits
 *      only, on liability, expense or equity accounts; the money account is credited their total.
 *   CR Cash Receive / BR Bank Receive: money comes in. Credit-only lines on asset, liability, income or equity
 *      accounts; the money account is debited their total.
 *   JV Journal Voucher / CV Contra Voucher: free debit and credit lines on any account; they must balance.
 *   Mint's earlier kinds (journal, payment, receipt, contra) were all balanced free lines: they count as JV (contra as CV).
 *
 * Withdraw / Deposit / Transfer / Cash Out (transfers): which money accounts each type moves between. Withdraw
 *   Bank → Cash, Deposit Cash → Bank, Transfer between any Bank / Mobile Bank / Cash, Cash Out Mobile Bank → Cash with
 *   the cash-out charge (a percent of the amount, the mobile account's own by default) taken on top from the mobile
 *   account.
 *
 * Pay Expense / Incomes: paid from (deposited to) a money account; each row an expense (income) account.
 *
 * Cheques: rows the engine keeps from sales, purchases and payments that carry a cheque no. (syncCheques in
 *   engine.ts). Open until cleared (into a money account, on a date) or cancelled / bounced (the amount goes back on
 *   the customer's or supplier's balance); then they don't change again.
 */
import { BooksError } from './posting.js';

export type MoneyGroup = 'cash' | 'bank' | 'mobile_bank';
export const MONEY: MoneyGroup[] = ['cash', 'bank', 'mobile_bank'];
const GROUP_WORD: Record<MoneyGroup, string> = { cash: 'Cash', bank: 'Bank', mobile_bank: 'Mobile Bank' };

const r2 = (n: any) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const idOf = (v: any) => (v && typeof v === 'object' && v._id ? String(v._id) : v ? String(v) : '');
const an = (w: string) => (/^[aeiou]/i.test(w) ? 'an' : 'a');

/** The money group an account counts as here, or undefined (not a cash / bank / mobile bank account, or inactive). */
export const moneyGroup = (a: any): MoneyGroup | undefined =>
	a && a.type === 'asset' && a.isActive !== false && MONEY.includes(a.group) ? a.group : undefined;

/* ------------------------------------------------------------------ vouchers */

export type VoucherKind = 'CP' | 'BP' | 'CR' | 'BR' | 'JV' | 'CV';
type VoucherRule = { label: string; money?: MoneyGroup[]; side?: 'debit' | 'credit'; lineTypes?: string[] };

export const VOUCHER_RULES: Record<VoucherKind, VoucherRule> = {
	CP: { label: 'Cash Payment', money: ['cash'], side: 'debit', lineTypes: ['liability', 'expense', 'equity'] },
	BP: { label: 'Bank Payment', money: ['bank', 'mobile_bank'], side: 'debit', lineTypes: ['liability', 'expense', 'equity'] },
	CR: { label: 'Cash Receive', money: ['cash'], side: 'credit', lineTypes: ['asset', 'liability', 'income', 'equity'] },
	BR: { label: 'Bank Receive', money: ['bank', 'mobile_bank'], side: 'credit', lineTypes: ['asset', 'liability', 'income', 'equity'] },
	JV: { label: 'Journal Voucher' },
	CV: { label: 'Contra Voucher' },
};

/** Mint's voucher types before HP-04, as the kinds they were (all balanced free lines). */
export const LEGACY_VOUCHER: Record<string, VoucherKind> = { journal: 'JV', payment: 'JV', receipt: 'JV', contra: 'CV' };

/** A voucher's kind: one of the six, an earlier type mapped, or undefined. */
export const voucherKind = (t: any): VoucherKind | undefined => {
	const s = String(t || '').trim();
	if ((VOUCHER_RULES as any)[s.toUpperCase()]) return s.toUpperCase() as VoucherKind;
	return LEGACY_VOUCHER[s.toLowerCase()];
};

const used = (lines: any) => (Array.isArray(lines) ? lines : []).filter((l: any) => l && (r2(l.debit) || r2(l.credit)));

/**
 * Checks a voucher against its kind's rules and returns its amount (total debit, or the credit lines' total for a
 * receive). `money` is the voucher's cash / bank account (null when none was chosen), `accounts` its lines' by id.
 */
export const checkVoucher = (v: any, money: any, accounts: Map<string, any>): number => {
	const kind = voucherKind(v?.voucherType);
	if (!kind) throw new BooksError('Choose the voucher type: CP, BP, CR, BR, JV or CV.', 'voucher_rule');
	const rule = VOUCHER_RULES[kind];
	const label = rule.label;
	const lines = used(v.lines);
	if (!lines.length) throw new BooksError(`${label}: add at least one line with an amount.`, 'voucher_rule');
	if (rule.money) {
		const words = rule.money.map(g => GROUP_WORD[g]).join(' or ');
		if (!money) throw new BooksError(`${label}: choose the ${words} account.`, 'voucher_rule');
		const g = moneyGroup(money);
		if (!g || !rule.money.includes(g)) throw new BooksError(`${label}: ${money.name} isn’t ${an(words)} ${words} account.`, 'voucher_rule');
	}
	let debit = 0;
	let credit = 0;
	for (const l of lines) {
		const d = r2(l.debit);
		const c = r2(l.credit);
		if (d < 0 || c < 0) throw new BooksError(`${label}: amounts can’t be negative.`, 'voucher_rule');
		if (d && c) throw new BooksError(`${label}: a line is either a debit or a credit, not both.`, 'voucher_rule');
		const a = accounts.get(idOf(l.account));
		if (!a) throw new BooksError(`${label}: choose an account for every line.`, 'voucher_rule');
		if (a.isActive === false) throw new BooksError(`${label}: ${a.name} is inactive.`, 'voucher_rule');
		if (rule.side === 'debit' && c) throw new BooksError(`${label}: lines are debits only.`, 'voucher_rule');
		if (rule.side === 'credit' && d) throw new BooksError(`${label}: lines are credits only.`, 'voucher_rule');
		if (rule.lineTypes && !rule.lineTypes.includes(a.type))
			throw new BooksError(`${label}: ${a.name} is ${an(a.type || 'x')} ${a.type} account; lines take ${rule.lineTypes.join(', ')} accounts.`, 'voucher_rule');
		if (money && idOf(money._id) === idOf(a._id)) throw new BooksError(`${label}: ${a.name} is the voucher’s own account.`, 'voucher_rule');
		debit += d;
		credit += c;
	}
	if (!rule.side && r2(debit) !== r2(credit))
		throw new BooksError(`${label}: debit (${r2(debit)}) and credit (${r2(credit)}) must be equal.`, 'voucher_unbalanced');
	return r2(rule.side === 'credit' ? credit : debit);
};

/** The lines a voucher posts: its own, plus the cash / bank account's balancing line for CP / BP / CR / BR. */
export const voucherLines = (v: any): { account: string; debit: number; credit: number; note?: string }[] => {
	const lines = used(v?.lines).map((l: any) => ({ account: idOf(l.account), debit: r2(l.debit), credit: r2(l.credit), note: l.note }));
	const kind = voucherKind(v?.voucherType);
	const side = kind ? VOUCHER_RULES[kind].side : undefined;
	if (!side || !idOf(v.account)) return lines;
	const total = r2(lines.reduce((s: number, l: any) => s + (side === 'debit' ? l.debit : l.credit), 0));
	return [...lines, { account: idOf(v.account), debit: side === 'credit' ? total : 0, credit: side === 'debit' ? total : 0, note: v.note }];
};

/* ---------------------------------------------- withdraw / deposit / transfer / cash out */

export type TransferType = 'withdraw' | 'deposit' | 'transfer' | 'cash_out';
export const TRANSFER_RULES: Record<TransferType, { from: MoneyGroup[]; to: MoneyGroup[]; label: string }> = {
	withdraw: { from: ['bank'], to: ['cash'], label: 'Withdraw' },
	deposit: { from: ['cash'], to: ['bank'], label: 'Deposit' },
	transfer: { from: MONEY, to: MONEY, label: 'Transfer' },
	cash_out: { from: ['mobile_bank'], to: ['cash'], label: 'Cash Out' },
};

/** A transfer's type: HK writes `cash-out`, Mint `cash_out`. */
export const transferType = (t: any): TransferType | undefined => {
	const s = String(t || 'transfer').trim().replace('-', '_') as TransferType;
	return TRANSFER_RULES[s] ? s : undefined;
};

const groupWords = (gs: MoneyGroup[]) => (gs.length === MONEY.length ? 'a Bank, Mobile Bank or Cash' : gs.map(g => `${an(GROUP_WORD[g])} ${GROUP_WORD[g]}`).join(' or '));

/** The charge for a cash-out of `amount` at `percent` %. */
export const cashOutCharge = (amount: number, percent: number) => r2(((Number(amount) || 0) * (Number(percent) || 0)) / 100);

/**
 * Checks a transfer and returns the fields the books set: a cash-out's `chargePercent` (as sent, else the mobile
 * account's own) and `charge` worked out from it; for the others the charge as sent and no percent.
 */
export const transferRules = (t: any, from: any, to: any): { charge: number; chargePercent: number | null } => {
	const type = transferType(t?.type);
	if (!type) throw new BooksError('Choose Withdraw, Deposit, Transfer or Cash Out.', 'transfer_rule');
	const rule = TRANSFER_RULES[type];
	if (!from) throw new BooksError('Choose the account to take from.', 'transfer_rule');
	if (!to) throw new BooksError('Choose the account to put into.', 'transfer_rule');
	if (idOf(from._id) === idOf(to._id)) throw new BooksError('From and To must be different accounts.', 'transfer_rule');
	if (!(Number(t.amount) > 0)) throw new BooksError('Enter an amount.', 'transfer_rule');
	const fg = moneyGroup(from);
	const tg = moneyGroup(to);
	if (!fg || !rule.from.includes(fg)) throw new BooksError(`${rule.label}: take from ${groupWords(rule.from)} account (${from.name} isn’t one).`, 'transfer_rule');
	if (!tg || !rule.to.includes(tg)) throw new BooksError(`${rule.label}: put into ${groupWords(rule.to)} account (${to.name} isn’t one).`, 'transfer_rule');
	if (type === 'cash_out') {
		const given = t.chargePercent;
		const percent = given === undefined || given === null || given === '' ? Number(from.cashoutCharge) || 0 : Number(given);
		if (!(percent >= 0) || percent >= 100) throw new BooksError('The cash-out charge is a percent from 0 to 100.', 'transfer_rule');
		return { chargePercent: percent, charge: cashOutCharge(Number(t.amount), percent) };
	}
	const charge = r2(t.charge);
	if (charge < 0) throw new BooksError('The charge can’t be negative.', 'transfer_rule');
	return { charge, chargePercent: null };
};

/* ------------------------------------------------------- pay expense / incomes */

/**
 * Pay Expense (`kind` expense: paid from `money`, rows on expense accounts) and Incomes (income: deposited to `money`,
 * rows on income accounts). `accounts` holds the rows' accounts by id.
 */
export const rowsRules = (kind: 'expense' | 'income', doc: any, money: any, accounts: Map<string, any>) => {
	const label = kind === 'expense' ? 'Pay Expense' : 'Incomes';
	if (!money) throw new BooksError(kind === 'expense' ? 'Choose the account to pay from.' : 'Choose the account to deposit to.', 'rows_rule');
	if (!moneyGroup(money)) throw new BooksError(`${label}: ${money.name} isn’t a Cash, Bank or Mobile Bank account.`, 'rows_rule');
	const rows = (Array.isArray(doc?.items) ? doc.items : []).filter((r: any) => r && (r2(r.amount) || idOf(r.account)));
	if (!rows.length) throw new BooksError(`${label}: add a row with an amount.`, 'rows_rule');
	for (const r of rows) {
		const a = accounts.get(idOf(r.account));
		if (!a) throw new BooksError(`${label}: choose ${kind === 'expense' ? 'an expense' : 'an income'} for every row.`, 'rows_rule');
		if (!(r2(r.amount) > 0)) throw new BooksError(`${label}: every row needs an amount above zero.`, 'rows_rule');
		if (a.type !== kind) throw new BooksError(`${label}: ${a.name} isn’t ${an(kind)} ${kind} account.`, 'rows_rule');
		if (a.isActive === false) throw new BooksError(`${label}: ${a.name} is inactive.`, 'rows_rule');
	}
	return r2(rows.reduce((s: number, r: any) => s + r2(r.amount), 0));
};

/* -------------------------------------------------------------------- cheques */

const has = (s: any) => !!String(s ?? '').trim();
const CLOSED = ['cleared', 'bounced', 'cancelled'];
export const chequeClosed = (status: any) => CLOSED.includes(String(status || ''));
const closedWord = (s: string) => (s === 'cleared' ? 'cleared' : s === 'bounced' ? 'bounced' : 'cancelled');

/** The cheques a sale / purchase (payments rows) or a trader payment carries. */
export const chequesOf = (kind: 'sale' | 'purchase' | 'payment', doc: any): { chequeNo: string; amount: number }[] => {
	if (!doc) return [];
	if (kind === 'payment') return has(doc.chequeNo) && r2(doc.amount) > 0 ? [{ chequeNo: String(doc.chequeNo).trim(), amount: r2(doc.amount) }] : [];
	const out = new Map<string, number>();
	for (const p of Array.isArray(doc.payments) ? doc.payments : [])
		if (p && has(p.chequeNo) && r2(p.amount) > 0) out.set(String(p.chequeNo).trim(), r2((out.get(String(p.chequeNo).trim()) || 0) + r2(p.amount)));
	return [...out].map(([chequeNo, amount]) => ({ chequeNo, amount }));
};

/**
 * A sale / purchase / payment edit can't change or drop a cheque that is already cleared or cancelled: the books
 * cleared that amount. `closed` are its cheque rows that are no longer open.
 */
export const keepClosedCheques = (kind: 'sale' | 'purchase' | 'payment', after: any, closed: any[]) => {
	if (!closed.length) return;
	const now = new Map(chequesOf(kind, after).map(c => [c.chequeNo, c.amount]));
	for (const c of closed) {
		const amount = now.get(String(c.chequeNo));
		if (amount === undefined || r2(amount) !== r2(c.amount))
			throw new BooksError(`Cheque ${c.chequeNo} is already ${closedWord(c.status)}: its amount can’t change and it can’t be removed.`, 'cheque_rule');
	}
};

/**
 * A cheque's change (Clearing Cheque). `before` null is a new one: cheques come from sales, purchases and payments,
 * so a new one is refused. A closed cheque doesn't change again; an open one changes only its status, clearing
 * account, encash date and note. Clearing needs an active money account (`bank`) and an encash date.
 */
export const chequeRules = (before: any, after: any, bank: any | null) => {
	if (!before) throw new BooksError('Cheques come from sales, purchases and payments with a cheque no.; clear or cancel them here.', 'cheque_rule');
	const same = (k: string) => idOf(after?.[k]) === idOf(before?.[k]);
	if (chequeClosed(before.status)) {
		if (!['status', 'bankAccount', 'encashDate', 'amount', 'direction', 'trader', 'chequeNo'].every(same))
			throw new BooksError(`This cheque is already ${closedWord(before.status)}.`, 'cheque_rule');
		return;
	}
	if (!['amount', 'direction', 'trader', 'chequeNo'].every(same))
		throw new BooksError('A cheque’s amount, type, customer / supplier and number come from its sale, purchase or payment: change them there.', 'cheque_rule');
	if (after?.status === 'cleared') {
		if (!bank) throw new BooksError(`Choose the account it was ${after.direction === 'issued' ? 'paid from' : 'deposited to'}.`, 'cheque_rule');
		if (!moneyGroup(bank)) throw new BooksError(`${bank.name} isn’t an active Cash, Bank or Mobile Bank account.`, 'cheque_rule');
	}
};
