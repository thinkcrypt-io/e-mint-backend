import { postingFor, discountOf, Ctx, Posting, Level } from '../posting';

/**
 * HK parity HP-01 (docs/accounting/HK_PARITY.md C1–C11): the figures HK's audit checked by hand
 * (hk-admin/docs/SYSTEM_AUDIT.md § 2, T12) must come out the same from Mint's posting rules.
 */

const ACC: Record<string, string> = {
	petty_cash: 'A-cash',
	accounts_receivable: 'A-ar',
	accounts_payable: 'A-ap',
	cheque_clearing: 'A-chq-in',
	cheque_payable: 'A-chq-out',
	resale_items: 'A-inv',
	tax_collected: 'A-taxout',
	tax_paid: 'A-taxin',
	sales: 'A-sales',
	purchases: 'A-purch',
	cogs: 'A-cogs',
	miscellaneous: 'A-misc',
	card_charge: 'A-card',
};

const ctxWith = (levels: Record<string, Level> = {}, over: Partial<Ctx> = {}): Ctx => ({
	acct: key => {
		if (!ACC[key]) throw new Error(`no ${key}`);
		return ACC[key];
	},
	methodAccount: id => ({ 'M-bkash': 'A-bkash', 'M-card': 'A-bank', 'M-cash': 'A-cash' } as any)[id],
	methodCharge: id => ({ 'M-card': 3 } as any)[id] || 0,
	product: id => (id === 'P-svc' ? { kind: 'service', name: 'Repair' } : id?.startsWith('P-') ? { kind: 'product', name: id, buyingPrice: 50 } : undefined),
	level: (p, w) => levels[`${p}@${w}`] || { inHand: 0, avgCost: 0 },
	saleCost: (_s, p) => (p === 'P-shirt' ? 360 : undefined),
	defaultWarehouse: 'W1',
	allowNegativeStock: false,
	...over,
});

const on = (p: Posting, account: string) => Math.round(p.lines.filter(l => l.account === account).reduce((s, l) => s + l.debit - l.credit, 0) * 100) / 100;
const balanced = (p: Posting) => {
	const d = p.lines.reduce((s, l) => s + l.debit, 0);
	const c = p.lines.reduce((s, l) => s + l.credit, 0);
	expect(d).toBeCloseTo(c, 2);
};

describe('C1 discountOf', () => {
	it('reads a percent discount off the subtotal, an amount as it is', () => {
		expect(discountOf({ discountType: 'percent', discount: 10, subtotal: 20000 })).toBe(2000);
		expect(discountOf({ discountType: 'percent', discount: 10, items: [{ total: 300 }, { total: 700 }] })).toBe(100);
		expect(discountOf({ discount: 150 })).toBe(150);
	});
});

describe('HK scenario (SYSTEM_AUDIT § 2)', () => {
	it('purchase: 50 shirts at 400, 10% off, 900 VAT — stock at 360, VAT to Tax Paid, cheque to Cheque Payable', () => {
		const p = postingFor(
			'purchase',
			{
				supplier: 'T-supp',
				items: [{ product: 'P-shirt', quantity: 50, price: 400, total: 20000 }],
				subtotal: 20000,
				discountType: 'percent',
				discount: 10,
				taxAmount: 900,
				netPayable: 18900,
				payments: [
					{ account: 'A-bank', amount: 10000 },
					{ account: 'A-bank', amount: 5000, chequeNo: 'CHQ-1' },
				],
			},
			ctxWith()
		);
		balanced(p);
		expect(p.moves).toEqual([{ product: 'P-shirt', warehouse: 'W1', quantity: 50, unitCost: 360 }]);
		expect(on(p, 'A-inv')).toBe(18000);
		expect(on(p, 'A-taxin')).toBe(900);
		expect(on(p, 'A-bank')).toBe(-10000);
		expect(on(p, 'A-chq-out')).toBe(-5000);
		expect(on(p, 'A-ap')).toBe(-3900);
		expect(p.patch.status).toBe('partial');
	});

	it('sale: 10 shirts at 700, 350 VAT, 200 off, 100 shipping = 7,250; bKash 5,000 + cheque 1,000', () => {
		const p = postingFor(
			'sale',
			{
				customer: 'T-cust',
				items: [{ product: 'P-shirt', quantity: 10, price: 700, total: 7000 }],
				subtotal: 7000,
				taxAmount: 350,
				discount: 200,
				shippingCharge: 100,
				netReceivable: 7250,
				payments: [
					{ paymentMethod: 'M-bkash', amount: 5000 },
					{ paymentMethod: 'M-cash', amount: 1000, chequeNo: 'CHQ-2' },
				],
			},
			ctxWith({ 'P-shirt@W1': { inHand: 50, avgCost: 360 } })
		);
		balanced(p);
		expect(on(p, 'A-sales')).toBe(-6900);
		expect(on(p, 'A-taxout')).toBe(-350);
		expect(on(p, 'A-bkash')).toBe(5000);
		expect(on(p, 'A-chq-in')).toBe(1000);
		expect(on(p, 'A-ar')).toBe(1250);
		expect(on(p, 'A-cogs')).toBe(3600);
		expect(p.patch.status).toBe('partial');
	});

	it('return: 2 shirts worth 1,430 (40 discount share, 70 VAT) — VAT off Tax Collected, cost at the sale’s 360', () => {
		const p = postingFor(
			'sale_return',
			{
				customer: 'T-cust',
				sale: 'S-1',
				items: [{ product: 'P-shirt', quantity: 2, price: 700, total: 1400 }],
				discount: 40,
				taxAmount: 70,
				total: 1430,
				refundType: 'cash_back',
				refundAmount: 1430,
				refundAccount: 'M-cash',
			},
			ctxWith({ 'P-shirt@W1': { inHand: 40, avgCost: 360 } })
		);
		balanced(p);
		expect(on(p, 'A-sales')).toBe(1360);
		expect(on(p, 'A-taxout')).toBe(70);
		expect(on(p, 'A-inv')).toBe(720);
		expect(on(p, 'A-cogs')).toBe(-720);
		expect(on(p, 'A-cash')).toBe(-1430);
		expect(on(p, 'A-ar')).toBe(0);
	});

	it('cash-out: 4,000 from bKash at 2% books 80 to Card/Mobile Banking Charge', () => {
		const p = postingFor('transfer', { type: 'cash_out', fromAccount: 'A-bkash', toAccount: 'A-cash', amount: 4000, charge: 80 }, ctxWith());
		balanced(p);
		expect(on(p, 'A-card')).toBe(80);
		expect(on(p, 'A-bkash')).toBe(-4080);
	});

	it('a plain transfer charge stays Miscellaneous', () => {
		const p = postingFor('transfer', { type: 'withdraw', fromAccount: 'A-bank', toAccount: 'A-cash', amount: 3000, charge: 10 }, ctxWith());
		expect(on(p, 'A-misc')).toBe(10);
		expect(on(p, 'A-card')).toBe(0);
	});
});

describe('C7 payment method charge', () => {
	it('a sale paid by a 3% card method lands in its bank and books the fee', () => {
		const p = postingFor(
			'sale',
			{ customer: 'T', items: [{ product: 'P-svc', quantity: 1, total: 1000 }], netReceivable: 1000, taxAmount: 0, payments: [{ paymentMethod: 'M-card', amount: 1000 }] },
			ctxWith()
		);
		balanced(p);
		expect(on(p, 'A-bank')).toBe(970);
		expect(on(p, 'A-card')).toBe(30);
		expect(p.patch.status).toBe('paid');
	});
	it('a receipt by card books the fee too; a cheque receipt does not', () => {
		const card = postingFor('payment', { trader: 'T', amount: 500, paymentMethod: 'M-card' }, ctxWith());
		expect(on(card, 'A-card')).toBe(15);
		expect(on(card, 'A-bank')).toBe(485);
		const chq = postingFor('payment', { trader: 'T', amount: 500, paymentMethod: 'M-card', chequeNo: '9' }, ctxWith());
		expect(on(chq, 'A-card')).toBe(0);
		expect(on(chq, 'A-chq-in')).toBe(500);
	});
	it('a sale with no charge never asks the chart for the charge account', () => {
		const ctx = ctxWith({}, { acct: k => (k === 'card_charge' ? (() => { throw new Error('old chart'); })() : ACC[k]) });
		expect(() => postingFor('sale', { customer: 'T', items: [], netReceivable: 100, taxAmount: 0, payments: [{ paymentMethod: 'M-bkash', amount: 100 }] }, ctx)).not.toThrow();
	});
});

describe('C4 purchase return', () => {
	it('VAT back off Tax Paid; goods out at the price net of the discount', () => {
		const p = postingFor(
			'purchase_return',
			{ supplier: 'S', items: [{ product: 'P-shirt', quantity: 5, price: 400, total: 2000 }], discount: 200, taxAmount: 90, total: 1890 },
			ctxWith({ 'P-shirt@W1': { inHand: 50, avgCost: 360 } })
		);
		balanced(p);
		expect(p.moves[0]).toEqual({ product: 'P-shirt', warehouse: 'W1', quantity: -5, unitCost: 360 });
		expect(on(p, 'A-inv')).toBe(-1800);
		expect(on(p, 'A-taxin')).toBe(-90);
		expect(on(p, 'A-purch')).toBe(0);
		expect(on(p, 'A-ap')).toBe(1890);
	});
});

describe('C5 exchange (HK T12)', () => {
	const doc = {
		customer: 'T',
		returnItems: [{ product: 'P-shirt', quantity: 1, price: 700, total: 700 }],
		newItems: [{ product: 'P-polo', quantity: 1, price: 800, total: 800 }],
		returnDiscount: 20,
		returnTax: 35,
		newTax: 40,
		paidAmount: 500,
		account: 'M-cash',
	};
	const levels = { 'P-shirt@W1': { inHand: 5, avgCost: 360 }, 'P-polo@W1': { inHand: 5, avgCost: 400 } };
	it('both switches on: 715 back, 840 out, 5 net tax; payment capped at the 125 difference', () => {
		const p = postingFor('exchange', doc, ctxWith(levels));
		balanced(p);
		expect(p.patch).toMatchObject({ returnTotal: 715, newTotal: 840, difference: 125, paidAmount: 125 });
		expect(on(p, 'A-taxout')).toBe(-5);
		expect(on(p, 'A-sales')).toBe(-120);
		expect(on(p, 'A-cash')).toBe(125);
		expect(on(p, 'A-ar')).toBe(0);
	});
	it('both off: 700 back, 800 out, no tax, payment capped at 100', () => {
		const p = postingFor('exchange', doc, ctxWith(levels, { exchangeTax: false, exchangeKeepDiscount: false }));
		balanced(p);
		expect(p.patch).toMatchObject({ returnTotal: 700, newTotal: 800, difference: 100, paidAmount: 100, returnTax: 0, newTax: 0 });
		expect(on(p, 'A-taxout')).toBe(0);
		expect(on(p, 'A-sales')).toBe(-100);
	});
});

describe('C6 restocking fee, C11 line warehouse', () => {
	it('a restocking fee is kept as Sales income', () => {
		const p = postingFor('product_return', { customer: 'T', items: [{ product: 'P-svc', quantity: 1, total: 500 }], total: 500, restockingFee: 50 }, ctxWith());
		balanced(p);
		expect(on(p, 'A-sales')).toBe(450);
		expect(on(p, 'A-ar')).toBe(-450);
	});
	it('a line with its own warehouse takes stock from there', () => {
		const p = postingFor(
			'sale',
			{ customer: 'T', items: [{ product: 'P-a', quantity: 1, total: 100, warehouse: 'W2' }], netReceivable: 100, taxAmount: 0 },
			ctxWith({ 'P-a@W2': { inHand: 3, avgCost: 60 } })
		);
		expect(p.moves).toEqual([{ product: 'P-a', warehouse: 'W2', quantity: -1, unitCost: 60 }]);
	});
});
