// The engine module loads mongoose models lazily; only its pure rules are exercised here.
jest.mock('../../accountingPanel.function', () => ({ isAccountingProject: () => true }));
import { takenFrom, negativeBalance } from '../engine';
import { postingFor, Ctx, Level } from '../posting';

/** HK parity HP-02 (docs/accounting/HK_PARITY.md C12, C14). */

const A = '6b0000000000000000000001';
const B = '6b0000000000000000000002';

describe('C12 negative account balance', () => {
	it('counts only money going out of an account', () => {
		const t = takenFrom([
			{ account: A, debit: 0, credit: 5000 },
			{ account: A, debit: 1000, credit: 0 },
			{ account: B, debit: 700, credit: 0 },
			{ account: 'not-an-id', debit: 0, credit: 99 },
		]);
		expect(t.get(A)).toBe(4000);
		expect(t.has(B)).toBe(false);
		expect(t.has('not-an-id')).toBe(false);
	});
	it('refuses taking an account below zero, in words', () => {
		const e = negativeBalance('Petty Cash', 700, 5000);
		expect(e?.message).toBe('Petty Cash has 700.00; this takes 5,000.00. Negative account balances are turned off in Settings › Account.');
		expect(e?.code).toBe('books_negative_balance');
	});
	it('lets it go down to exactly zero', () => expect(negativeBalance('Petty Cash', 700, 700)).toBeNull());
});

const ctx = (levels: Record<string, Level>): Ctx => ({
	acct: k => `A-${k}`,
	methodAccount: () => undefined,
	methodCharge: () => 0,
	product: id => ({ kind: 'product', name: id === 'P1' ? 'Pen' : 'Book', buyingPrice: 10 }),
	level: (p, w) => levels[`${p}@${w}`] || { inHand: 0, avgCost: 0, known: false },
	saleCost: () => undefined,
	defaultWarehouse: 'W1',
	allowNegativeStock: false,
});
const sale = (items: any[]) => ({ customer: 'T1', warehouse: 'W1', items, netPayable: 100, payments: [] });

describe('C14 stock nothing was posted for', () => {
	it('is not refused, even across two lines of the same product', () => {
		expect(() => postingFor('sale', sale([{ product: 'P1', quantity: 3, price: 20, total: 60 }, { product: 'P1', quantity: 2, price: 20, total: 40 }]), ctx({}))).not.toThrow();
	});
	it('a known product short of stock still is', () => {
		expect(() => postingFor('sale', sale([{ product: 'P1', quantity: 3, price: 20, total: 60 }]), ctx({ 'P1@W1': { inHand: 1, avgCost: 10 } }))).toThrow(/Only 1 of Pen/);
		expect(() => postingFor('sale', sale([{ product: 'P1', quantity: 3, price: 20, total: 60 }]), ctx({ 'P1@W1': { inHand: 0, avgCost: 10 } }))).toThrow(/out of stock/);
	});
});
