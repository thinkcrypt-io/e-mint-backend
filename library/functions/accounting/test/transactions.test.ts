import { cashOutCharge, chequeRules, chequesOf, checkVoucher, keepClosedCheques, rowsRules, transferRules, voucherKind, voucherLines } from '../transactions';
import { postingFor } from '../posting';

/** HK parity HP-04 (docs/accounting/HK_PARITY.md C15): vouchers, transfers, Pay Expense / Incomes, cheques. */

const acct = (id: string, type: string, group: string, extra: any = {}) => ({ _id: id, name: id, type, group, ...extra });
const cash = acct('cash', 'asset', 'cash');
const bank = acct('bank', 'asset', 'bank');
const bkash = acct('bkash', 'asset', 'mobile_bank', { cashoutCharge: 1.85 });
const rent = acct('rent', 'expense', 'expense');
const loan = acct('loan', 'liability', 'payable');
const sales = acct('sales', 'income', 'sales');
const ar = acct('ar', 'asset', 'receivable');
const by = new Map([cash, bank, bkash, rent, loan, sales, ar].map(a => [a._id, a]));

describe('C15 vouchers', () => {
	it('reads Mint’s earlier types as JV / CV', () => {
		expect(voucherKind('journal')).toBe('JV');
		expect(voucherKind('payment')).toBe('JV');
		expect(voucherKind('contra')).toBe('CV');
		expect(voucherKind('cp')).toBe('CP');
		expect(voucherKind('XX')).toBeUndefined();
	});
	it('CP: debit lines on expense / liability, the cash account credited the total', () => {
		const v = { voucherType: 'CP', account: 'cash', lines: [{ account: 'rent', debit: 500 }, { account: 'loan', debit: 200 }] };
		expect(checkVoucher(v, cash, by)).toBe(700);
		expect(voucherLines(v)).toEqual([
			{ account: 'rent', debit: 500, credit: 0, note: undefined },
			{ account: 'loan', debit: 200, credit: 0, note: undefined },
			{ account: 'cash', debit: 0, credit: 700, note: undefined },
		]);
	});
	it('CP refuses a bank account, a credit line, an income line and its own account', () => {
		expect(() => checkVoucher({ voucherType: 'CP', lines: [{ account: 'rent', debit: 5 }] }, bank, by)).toThrow(/isn’t a Cash account/);
		expect(() => checkVoucher({ voucherType: 'CP', lines: [{ account: 'rent', credit: 5 }] }, cash, by)).toThrow(/debits only/);
		expect(() => checkVoucher({ voucherType: 'CP', lines: [{ account: 'sales', debit: 5 }] }, cash, by)).toThrow(/income account; lines take liability, expense, equity/);
		expect(() => checkVoucher({ voucherType: 'CP', lines: [{ account: 'rent', debit: 5 }] }, null, by)).toThrow(/choose the Cash account/);
		expect(() => checkVoucher({ voucherType: 'CR', lines: [{ account: 'cash', credit: 5 }] }, cash, by)).toThrow(/the voucher’s own account/);
	});
	it('BR: a mobile bank receives credit lines; the bank is debited', () => {
		const v = { voucherType: 'BR', account: 'bkash', lines: [{ account: 'ar', credit: 300 }] };
		expect(checkVoucher(v, bkash, by)).toBe(300);
		expect(voucherLines(v).at(-1)).toEqual({ account: 'bkash', debit: 300, credit: 0, note: undefined });
	});
	it('JV must balance; a line is a debit or a credit', () => {
		expect(() => checkVoucher({ voucherType: 'JV', lines: [{ account: 'rent', debit: 5 }, { account: 'cash', credit: 4 }] }, null, by)).toThrow(/must be equal/);
		expect(() => checkVoucher({ voucherType: 'JV', lines: [{ account: 'rent', debit: 5, credit: 5 }] }, null, by)).toThrow(/not both/);
		expect(checkVoucher({ voucherType: 'journal', lines: [{ account: 'rent', debit: 5 }, { account: 'cash', credit: 5 }] }, null, by)).toBe(5);
	});
	it('posts a CP with its money line, balanced', () => {
		const ctx: any = { acct: (k: string) => k, methodAccount: () => undefined, methodCharge: () => 0, level: () => ({ inHand: 0, avgCost: 0 }), defaultWarehouse: 'w' };
		const p = postingFor('voucher', { voucherType: 'CP', account: 'aaaaaaaaaaaaaaaaaaaaaaaa', lines: [{ account: 'bbbbbbbbbbbbbbbbbbbbbbbb', debit: 250 }] }, ctx);
		const net = (a: string) => p.lines.filter(l => l.account === a).reduce((n, l) => n + l.debit - l.credit, 0);
		expect(net('bbbbbbbbbbbbbbbbbbbbbbbb')).toBe(250);
		expect(net('aaaaaaaaaaaaaaaaaaaaaaaa')).toBe(-250);
	});
});

describe('C15 transfers', () => {
	it('Withdraw is Bank → Cash only', () => {
		expect(transferRules({ type: 'withdraw', amount: 100 }, bank, cash)).toEqual({ charge: 0, chargePercent: null });
		expect(() => transferRules({ type: 'withdraw', amount: 100 }, cash, bank)).toThrow(/take from a Bank account \(cash isn’t one\)/);
	});
	it('Deposit is Cash → Bank; Transfer any money account to another', () => {
		expect(() => transferRules({ type: 'deposit', amount: 1 }, cash, bkash)).toThrow(/put into a Bank account/);
		expect(transferRules({ type: 'transfer', amount: 1, charge: 10 }, bkash, bank)).toEqual({ charge: 10, chargePercent: null });
		expect(() => transferRules({ type: 'transfer', amount: 1 }, bank, rent)).toThrow(/put into a Bank, Mobile Bank or Cash account/);
		expect(() => transferRules({ type: 'transfer', amount: 1 }, bank, bank)).toThrow(/different accounts/);
		expect(() => transferRules({ type: 'transfer', amount: 0 }, bank, cash)).toThrow(/Enter an amount/);
	});
	it('Cash Out: Mobile Bank → Cash, the charge from the account’s own percent unless sent', () => {
		expect(transferRules({ type: 'cash_out', amount: 1000 }, bkash, cash)).toEqual({ chargePercent: 1.85, charge: 18.5 });
		expect(transferRules({ type: 'cash-out', amount: 1000, chargePercent: 2 }, bkash, cash)).toEqual({ chargePercent: 2, charge: 20 });
		expect(() => transferRules({ type: 'cash_out', amount: 1000, chargePercent: 100 }, bkash, cash)).toThrow(/0 to 100/);
		expect(() => transferRules({ type: 'cash_out', amount: 10 }, bank, cash)).toThrow(/take from a Mobile Bank account/);
		expect(cashOutCharge(1234, 1.85)).toBe(22.83);
	});
	it('refuses an inactive account', () => {
		expect(() => transferRules({ type: 'transfer', amount: 1 }, { ...bank, isActive: false }, cash)).toThrow(/isn’t one/);
	});
});

describe('C15 Pay Expense / Incomes', () => {
	it('pays from a money account into expense rows', () => {
		expect(rowsRules('expense', { items: [{ account: 'rent', amount: 400 }, { account: 'rent', amount: 100 }] }, cash, by)).toBe(500);
		expect(() => rowsRules('expense', { items: [{ account: 'rent', amount: 1 }] }, rent, by)).toThrow(/isn’t a Cash, Bank or Mobile Bank/);
		expect(() => rowsRules('expense', { items: [{ account: 'sales', amount: 1 }] }, cash, by)).toThrow(/isn’t an expense account/);
		expect(() => rowsRules('expense', { items: [{ account: 'rent', amount: 0 }] }, cash, by)).toThrow(/amount above zero/);
		expect(() => rowsRules('expense', { items: [] }, cash, by)).toThrow(/add a row/);
	});
	it('deposits income rows into a money account', () => {
		expect(rowsRules('income', { items: [{ account: 'sales', amount: 70 }] }, bkash, by)).toBe(70);
		expect(() => rowsRules('income', { items: [{ account: 'rent', amount: 1 }] }, bkash, by)).toThrow(/isn’t an income account/);
		expect(() => rowsRules('income', { items: [{ account: 'sales', amount: 1 }] }, null, by)).toThrow(/deposit to/);
	});
});

describe('C15 cheques', () => {
	it('finds the cheques of a sale’s payments and of a payment', () => {
		expect(chequesOf('sale', { payments: [{ amount: 500, chequeNo: ' 101 ' }, { amount: 200 }, { amount: 100, chequeNo: '101' }] })).toEqual([{ chequeNo: '101', amount: 600 }]);
		expect(chequesOf('payment', { amount: 900, chequeNo: 'X9' })).toEqual([{ chequeNo: 'X9', amount: 900 }]);
		expect(chequesOf('payment', { amount: 900 })).toEqual([]);
	});
	it('an edit can’t change or drop a cleared cheque', () => {
		const closed = [{ chequeNo: '101', amount: 600, status: 'cleared' }];
		expect(() => keepClosedCheques('sale', { payments: [{ amount: 600, chequeNo: '101' }] }, closed)).not.toThrow();
		expect(() => keepClosedCheques('sale', { payments: [{ amount: 500, chequeNo: '101' }] }, closed)).toThrow(/already cleared/);
		expect(() => keepClosedCheques('sale', { payments: [] }, closed)).toThrow(/can’t be removed/);
	});
	it('clearing needs a money account; a closed cheque doesn’t change; new ones come from documents', () => {
		const open = { status: 'open', amount: 600, direction: 'received', trader: 't1', chequeNo: '101' };
		expect(() => chequeRules(null, open, null)).toThrow(/come from sales/);
		expect(() => chequeRules(open, { ...open, status: 'cleared' }, null)).toThrow(/deposited to/);
		expect(() => chequeRules(open, { ...open, status: 'cleared' }, rent)).toThrow(/isn’t an active Cash, Bank/);
		expect(() => chequeRules(open, { ...open, status: 'cleared', bankAccount: 'bank' }, bank)).not.toThrow();
		expect(() => chequeRules(open, { ...open, amount: 5 }, null)).toThrow(/change them there/);
		const done = { ...open, status: 'cleared', bankAccount: 'bank' };
		expect(() => chequeRules(done, { ...done, status: 'open' }, bank)).toThrow(/already cleared/);
		expect(() => chequeRules(done, { ...done, note: 'ok' }, bank)).not.toThrow();
	});
	it('a cancelled cheque goes back on the customer like a bounced one', () => {
		const ctx: any = { acct: (k: string) => k, methodAccount: () => undefined, methodCharge: () => 0, level: () => ({ inHand: 0, avgCost: 0 }), defaultWarehouse: 'w' };
		const t = 'cccccccccccccccccccccccc';
		const p = postingFor('cheque', { status: 'cancelled', direction: 'received', amount: 600, trader: t }, ctx);
		expect(p.lines.find(l => l.account === 'accounts_receivable')).toMatchObject({ debit: 600, trader: t });
		expect(p.lines.find(l => l.account === 'cheque_clearing')).toMatchObject({ credit: 600 });
	});
});
