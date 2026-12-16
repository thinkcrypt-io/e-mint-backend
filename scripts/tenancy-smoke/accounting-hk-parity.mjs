// HK parity HP-01 + HP-02 + HP-03 + HP-04 (docs/accounting/HK_PARITY.md): a fresh accounting project's built-in accounts are pre-built and
// fixed, and HK's hand-checked scenario figures come out the same through the real API (percent discount, VAT, cheques,
// card charge, return VAT). Run against a scratch backend: SMOKE_ROOT=http://localhost:<port> SMOKE_MONGO=<its db>.
import { call, ok, done } from './lib.mjs';

const stamp = Date.now();
let r = await call('POST', '/tenant/api/auth/register', { name: 'Hk Parity', email: `hk${stamp}@example.com`, password: 'tenant-pass-123', organization: `HK ${stamp}`, country: 'BD' });
const t = r.body?.token;
ok('owner registers', !!t, JSON.stringify(r.body).slice(0, 200));
r = await call('POST', '/tenant/api/projects', { name: 'Parity Books', type: 'accounting' }, t);
const P = `/tenant/api/p/${r.body?._id}`;
let books;
for (let i = 0; i < 150; i++) {
	books = (await call('GET', `${P}/accounting/books`, null, t)).body;
	if (books?.status !== 'building') break;
	await new Promise(res => setTimeout(res, 2000));
}
ok('the books set themselves up', books?.status === 'ready', JSON.stringify(books).slice(0, 300));

const post = async (route, body) => await call('POST', `${P}/${route}`, body, t);
const put = async (route, id, body) => await call('PUT', `${P}/${route}/${id}`, body, t);
const del = async (route, id) => await call('DELETE', `${P}/${route}/${id}`, null, t);
const one = async (route, id) => (await call('GET', `${P}/${route}/${id}`, null, t)).body;
const all = async (route, q = '') => (await call('GET', `${P}/${route}?limit=999${q}`, null, t)).body?.doc || [];
const made = async (route, body, label) => {
	const x = await post(route, body);
	ok(label, x.status === 201, `${x.status} ${JSON.stringify(x.body).slice(0, 300)}`);
	return x.body?.doc;
};
const on = async (account, sourceType) => {
	const lines = (await all('journal')).flatMap(j => (j.lines ? j.lines.map(l => ({ ...l, sourceType: j.sourceType })) : [j]));
	return Math.round(lines.filter(l => String(l.account?._id || l.account) === String(account) && (!sourceType || l.sourceType === sourceType)).reduce((s, l) => s + (l.debit || 0) - (l.credit || 0), 0) * 100) / 100;
};
const trial = async label => {
	const lines = await all('journal');
	const d = lines.reduce((s, l) => s + (l.debit || 0), 0);
	const c = lines.reduce((s, l) => s + (l.credit || 0), 0);
	ok(`trial balance nets to 0 — ${label}`, Math.abs(d - c) < 0.005, `debit ${d} credit ${c}`);
};

// ---- the pre-built chart
const chart = await all('accounts');
const A = Object.fromEntries(chart.filter(x => x.systemKey).map(x => [x.systemKey, x._id]));
ok('31 built-in accounts, Card/Mobile Banking Charge among them', Object.keys(A).length === 31 && !!A.card_charge, Object.keys(A).length);
r = await del('accounts', A.petty_cash);
ok('Petty Cash can’t be deleted', r.status === 400 && r.body?.code === 'account_built_in', `${r.status} ${JSON.stringify(r.body)}`);
r = await put('accounts', A.petty_cash, { type: 'expense' });
ok('…nor retyped', r.status === 400 && r.body?.code === 'account_built_in', `${r.status} ${JSON.stringify(r.body)}`);
r = await put('accounts', A.sales, { group: 'expense' });
ok('…nor regrouped', r.status === 400, `${r.status} ${JSON.stringify(r.body)}`);
r = await put('accounts', A.petty_cash, { name: 'Cash Box' });
ok('…but renamed', r.status === 200 && (await one('accounts', A.petty_cash))?.name === 'Cash Box', `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
r = await post('accounts', { name: 'Fake Sales', type: 'income', group: 'sales', systemKey: 'sales' });
ok('no new account can claim a system key', r.status === 400, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);

// ---- HK scenario: purchase 50 shirts at 400, 10% off, 900 VAT
const bank = await made('accounts', { name: 'City Bank', type: 'asset', group: 'bank', openingBalance: 100000, isActive: true }, 'City Bank with 100,000');
const W1 = (await all('warehouses')).find(w => w.name === 'Main')?._id;
const shirt = await made('products', { name: 'Shirt', kind: 'product', sellingPrice: 700, buyingPrice: 400 }, 'a shirt');
const supp = await made('traders', { kind: 'supplier', name: 'Supplier' }, 'a supplier');
const cust = await made('traders', { kind: 'customer', name: 'Customer' }, 'a customer');
const purchase = await made(
	'purchases',
	{
		date: new Date().toISOString(),
		supplier: supp._id,
		warehouse: W1,
		items: [{ product: shirt._id, productName: 'Shirt', quantity: 50, price: 400, discount: 0 }],
		taxAmount: 900,
		discountType: 'percent',
		discount: 10,
		payments: [
			{ account: bank._id, accountName: 'City Bank', amount: 10000 },
			{ account: bank._id, accountName: 'City Bank', amount: 5000, chequeNo: 'CHQ-1' },
		],
	},
	'purchase 10% off'
);
await trial('purchase');
ok('purchase net 18,900', purchase?.netPayable === 18900, purchase?.netPayable);
let s = (await all('stocks', `&product=${shirt._id}`))[0];
ok('shirts in at 360 (discount taken off)', s?.inHand === 50 && s?.avgCost === 360, JSON.stringify(s));
ok('Resale Items 18,000', (await on(A.resale_items)) === 18000, await on(A.resale_items));
ok('VAT to Tax Paid', (await on(A.tax_paid)) === 900, await on(A.tax_paid));
ok('cheque waits in Cheque Payable', (await on(A.cheque_payable)) === -5000, await on(A.cheque_payable));

// ---- sale paid by a 3% card method
const card = await made('payment-methods', { name: 'Visa', paymentType: 'bank', depositTo: bank._id, charge: 3, isActive: true }, 'a card method at 3%');
const sale = await made(
	'sales',
	{
		date: new Date().toISOString(),
		customer: cust._id,
		warehouse: W1,
		items: [{ product: shirt._id, productName: 'Shirt', quantity: 10, price: 700, discount: 0 }],
		taxAmount: 350,
		discountType: 'amount',
		discount: 200,
		roundUpDiscount: 0,
		shippingCharge: 100,
		payments: [{ paymentMethod: card._id, methodName: 'Visa', paymentType: 'bank', amount: 5000 }],
	},
	'sale 7,250 part paid by card'
);
await trial('sale');
ok('sale net 7,250', sale?.netReceivable === 7250, sale?.netReceivable);
ok('COGS 10 × 360', sale?.costOfGoods === 3600, sale?.costOfGoods);
ok('3% card charge 150 booked', (await on(A.card_charge)) === 150, await on(A.card_charge));
ok('Sales 6,900, Tax Collected 350', (await on(A.sales)) === -6900 && (await on(A.tax_collected)) === -350, `${await on(A.sales)} ${await on(A.tax_collected)}`);

// ---- HP-02 C13: customer / supplier balances kept from the journal
ok('customer owes 7,250 − 5,000', (await one('traders', cust._id))?.balance === 2250, (await one('traders', cust._id))?.balance);
ok('we owe the supplier 18,900 − 15,000', (await one('traders', supp._id))?.balance === 3900, (await one('traders', supp._id))?.balance);

// ---- return 2 shirts: 1,430 with 40 discount share and 70 VAT
const retBody = { date: new Date().toISOString(), sale: sale._id, customer: cust._id, warehouse: W1, items: [{ product: shirt._id, productName: 'Shirt', quantity: 2, price: 700 }], discount: 40, taxAmount: 70, refundType: 'cash_back', refundAmount: 1430 };
// HP-02 C12: Petty Cash holds nothing, and negative balances are off by default
r = await post('sale-returns', { ...retBody, refundAccount: A.petty_cash });
ok('a refund out of empty Petty Cash is refused', r.status === 400 && r.body?.code === 'books_negative_balance', `${r.status} ${JSON.stringify(r.body)}`);
ok('…in words', /^Cash Box has 0\.00; this takes 1,430\.00/.test(r.body?.message || ''), r.body?.message);
ok('…and nothing was saved', (await all('sale-returns')).length === 0 && (await on(A.petty_cash)) === 0, (await all('sale-returns')).length);
const settings = (await all('accounting-settings'))[0];
r = await put('accounting-settings', settings._id, { account: { ...(settings.account || {}), allowNegativeBalance: true } });
r = await post('sale-returns', { ...retBody, refundAccount: A.petty_cash, date: new Date().toISOString() });
ok('with "Allow negative account balance" on it goes through', r.status === 201, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
if (r.body?.doc?._id) await del('sale-returns', r.body.doc._id);
await put('accounting-settings', settings._id, { account: { ...(settings.account || {}), allowNegativeBalance: false } });
ok('deleting it puts Petty Cash back to 0', (await on(A.petty_cash)) === 0, await on(A.petty_cash));
const ret = await made('sale-returns', { ...retBody, refundAccount: bank._id }, 'return of 2 shirts, refunded from the bank');
await trial('return');
ok('return total 1,430', ret?.total === 1430, ret?.total);
ok('VAT back off Tax Collected (350 − 70)', (await on(A.tax_collected)) === -280, await on(A.tax_collected));
ok('Sales 6,900 − 1,360', (await on(A.sales)) === -5540, await on(A.sales));
s = (await all('stocks', `&product=${shirt._id}`))[0];
ok('42 shirts at 360', s?.inHand === 42 && s?.avgCost === 360, JSON.stringify(s));

// ---- HP-02 C14: with negative stock off, a product nothing was posted for isn't refused; a known one short of stock is
await put('accounting-settings', settings._id, { inventory: { ...(settings.inventory || {}), allowNegativeStock: false } });
const cap = await made('products', { name: 'Cap', kind: 'product', sellingPrice: 100, buyingPrice: 60 }, 'a cap, never stocked');
const sell = (product, name, quantity) => post('sales', { date: new Date().toISOString(), customer: cust._id, warehouse: W1, items: [{ product, productName: name, quantity, price: 100, discount: 0 }], discountType: 'amount', discount: 0, taxAmount: 0, payments: [] });
r = await sell(cap._id, 'Cap', 1);
ok('the cap sells though nothing was posted for it', r.status === 201, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
r = await sell(shirt._id, 'Shirt', 100);
ok('100 shirts out of 42 are refused', r.status === 400 && r.body?.code === 'not_enough_stock', `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);

// ---- HP-03 C16: account rules on every route, sub-accounts, delete marks a used account inactive
r = await post('accounts', { name: 'Rent', type: 'expense', group: 'cash' });
ok('an expense account can’t sit in Cash', r.status === 400 && r.body?.code === 'account_rules', `${r.status} ${JSON.stringify(r.body)}`);
r = await post('accounts', { name: 'Office Rent', type: 'expense' });
ok('with no group sent, an expense goes in Expense', r.status === 201 && r.body?.doc?.group === 'expense', `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
const rent = r.body?.doc;
r = await post('accounts', { name: 'bKash', type: 'asset', group: 'mobile_bank' });
ok('a Mobile Bank asks for its cashout charge', r.status === 400 && /cashout charge/.test(r.body?.message || ''), `${r.status} ${JSON.stringify(r.body)}`);
const bkash = await made('accounts', { name: 'bKash', type: 'asset', group: 'mobile_bank', cashoutCharge: 1.85 }, 'bKash at 1.85%');
const till = await made('accounts', { name: 'Till 2', type: 'expense', parent: A.petty_cash }, 'a sub-account of Petty Cash');
ok('…takes Petty Cash’s type and group', till?.type === 'asset' && till?.group === 'cash', `${till?.type} ${till?.group}`);
r = await put('accounts', bank._id, { parent: A.petty_cash });
ok('a bank can’t sit under Petty Cash', r.status === 400 && r.body?.code === 'account_parent', `${r.status} ${JSON.stringify(r.body)}`);
const sub = await made('accounts', { name: 'Till 2a', type: 'asset', group: 'cash', parent: till._id }, 'a sub-sub-account');
r = await put('accounts', till._id, { parent: sub._id });
ok('no loops', r.status === 400 && /sub-account of this account/.test(r.body?.message || ''), `${r.status} ${JSON.stringify(r.body)}`);
r = await post('accounts', { name: 'Top level', type: 'asset', group: 'cash', parent: null });
ok('a create sending parent: null is fine', r.status === 201, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
if (r.body?.doc?._id) await del('accounts', r.body.doc._id);
r = await put('accounts', bank._id, { openingBalance: 5 });
ok('an opening balance is fixed', r.status === 400 && r.body?.code === 'account_locked', `${r.status} ${JSON.stringify(r.body)}`);
r = await put('accounts', bank._id, { name: 'City Bank PLC', description: 'Main account' });
ok('…but a name is not', r.status === 200, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
r = await post('payment-methods', { name: 'Rent card', paymentType: 'bank', depositTo: rent._id, charge: 0 });
ok('a payment method deposits only to cash, bank or mobile bank', r.status === 400 && r.body?.code === 'payment_method_rules', `${r.status} ${JSON.stringify(r.body)}`);
r = await post('payment-methods', { name: 'Odd', paymentType: 'bank', depositTo: bank._id, charge: 120 });
ok('…with a charge up to 100%', r.status === 400, `${r.status} ${JSON.stringify(r.body)}`);
r = await del('accounts', rent._id);
ok('an unused account is deleted', r.status === 200 && !r.body?.deactivated && !(await all('accounts')).some(a => a._id === rent._id), `${r.status} ${JSON.stringify(r.body)}`);
r = await del('accounts', bank._id);
ok('a used account is marked inactive, not deleted', r.status === 200 && r.body?.deactivated && (await one('accounts', bank._id))?.isActive === false, `${r.status} ${JSON.stringify(r.body)}`);
ok('…and keeps its balance', (await on(bank._id)) !== 0, await on(bank._id));
r = await del('accounts', till._id);
ok('an account with sub-accounts is marked inactive', r.body?.deactivated && /sub-accounts/.test(r.body?.message || ''), `${r.status} ${JSON.stringify(r.body)}`);
r = await put('accounts', sub._id, { parent: null });
ok('parent: null makes a sub-account top level again', r.status === 200 && !(await one('accounts', sub._id))?.parent, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
r = await put('accounts', bank._id, { isActive: true });
ok('…and can be made active again', r.status === 200 && (await one('accounts', bank._id))?.isActive === true, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
r = await del('accounts', bkash._id);
ok('unused bKash is deleted', r.status === 200 && !r.body?.deactivated, `${r.status} ${JSON.stringify(r.body)}`);
await trial('after the account rules');

// ---- HP-04 C15: vouchers, Withdraw / Deposit / Transfer / Cash Out, Pay Expense, Incomes, cheques
const cashId = A.petty_cash;
const rocket = await made('accounts', { name: 'Rocket', type: 'asset', group: 'mobile_bank', cashoutCharge: 2, openingBalance: 5000 }, 'Rocket (mobile bank, 2%) with 5,000');
const rentAc = await made('accounts', { name: 'Shop Rent', type: 'expense' }, 'an expense account');
const commission = await made('accounts', { name: 'Commission', type: 'income' }, 'an income account');
const today = new Date().toISOString();
let cash0 = await on(cashId);
const bank0 = await on(bank._id);
r = await post('transfers', { date: today, type: 'withdraw', fromAccount: cashId, toAccount: bank._id, amount: 10 });
ok('Withdraw from Cash is refused (Bank → Cash only)', r.status === 400 && r.body?.code === 'transfer_rule', `${r.status} ${JSON.stringify(r.body)}`);
await made('transfers', { date: today, type: 'withdraw', fromAccount: bank._id, toAccount: cashId, amount: 2000 }, 'Withdraw 2,000 Bank → Cash');
ok('…Cash up 2,000, Bank down 2,000', (await on(cashId)) === cash0 + 2000 && (await on(bank._id)) === bank0 - 2000, `${await on(cashId)} ${await on(bank._id)}`);
r = await post('transfers', { date: today, type: 'deposit', fromAccount: cashId, toAccount: rocket._id, amount: 10 });
ok('Deposit into a mobile bank is refused (Cash → Bank only)', r.status === 400 && r.body?.code === 'transfer_rule', `${r.status} ${JSON.stringify(r.body)}`);
r = await post('transfers', { date: today, type: 'transfer', fromAccount: bank._id, toAccount: rentAc._id, amount: 10 });
ok('Transfer into an expense account is refused', r.status === 400 && r.body?.code === 'transfer_rule', `${r.status} ${JSON.stringify(r.body)}`);
const charge0 = await on(A.card_charge);
const co = await made('transfers', { date: today, type: 'cash_out', fromAccount: rocket._id, toAccount: cashId, amount: 1000 }, 'Cash Out 1,000 from Rocket, no charge sent');
const coDoc = await one('transfers', co?._id);
ok('…the charge is Rocket’s 2% = 20', coDoc?.chargePercent === 2 && coDoc?.charge === 20, JSON.stringify(coDoc).slice(0, 300));
ok('…Rocket pays 1,020, Cash gets 1,000, 20 to Card/Mobile Banking Charge', (await on(rocket._id)) === 3980 && (await on(A.card_charge)) === charge0 + 20, `${await on(rocket._id)} ${await on(A.card_charge)}`);
r = await put('transfers', co._id, { chargePercent: 1.5 });
ok('…an edit to 1.5% re-works the charge to 15', r.status === 200 && (await one('transfers', co._id))?.charge === 15 && (await on(rocket._id)) === 3985, `${r.status} ${await on(rocket._id)}`);

r = await post('vouchers', { date: today, voucherType: 'CP', account: bank._id, lines: [{ account: rentAc._id, accountName: 'Shop Rent', debit: 300 }] });
ok('CP from a bank account is refused', r.status === 400 && r.body?.code === 'voucher_rule', `${r.status} ${JSON.stringify(r.body)}`);
r = await post('vouchers', { date: today, voucherType: 'CP', account: cashId, lines: [{ account: commission._id, accountName: 'Commission', debit: 300 }] });
ok('CP with an income line is refused', r.status === 400 && r.body?.code === 'voucher_rule', `${r.status} ${JSON.stringify(r.body)}`);
cash0 = await on(cashId);
const cp = await made('vouchers', { date: today, voucherType: 'CP', account: cashId, lines: [{ account: rentAc._id, accountName: 'Shop Rent', debit: 300 }] }, 'CP 300 rent from Cash');
ok('…numbered CP-00001', cp?.code === 'CP-00001', cp?.code);
ok('…Cash down 300, rent up 300', (await on(cashId)) === cash0 - 300 && (await on(rentAc._id)) === 300, `${await on(cashId)} ${await on(rentAc._id)}`);
const br = await made('vouchers', { date: today, voucherType: 'BR', account: rocket._id, lines: [{ account: commission._id, accountName: 'Commission', credit: 150 }] }, 'BR 150 commission into Rocket');
ok('…numbered BR-00001, Rocket up 150', br?.code === 'BR-00001' && (await on(rocket._id)) === 4135, `${br?.code} ${await on(rocket._id)}`);
r = await post('vouchers', { date: today, voucherType: 'JV', lines: [{ account: rentAc._id, accountName: 'Shop Rent', debit: 50 }, { account: cashId, accountName: 'Cash', credit: 40 }] });
ok('an unbalanced JV is refused', r.status === 400 && /must be equal/.test(r.body?.message || ''), `${r.status} ${JSON.stringify(r.body)}`);
r = await put('vouchers', cp._id, { voucherType: 'JV', lines: [{ account: rentAc._id, accountName: 'Shop Rent', debit: 300 }, { account: cashId, accountName: 'Cash', credit: 300 }] });
const cpNow = await one('vouchers', cp._id);
ok('CP edited to a JV drops its cash account and still posts 300', r.status === 200 && !cpNow?.account && (await on(rentAc._id)) === 300 && (await on(cashId)) === cash0 - 300, `${r.status} ${JSON.stringify(r.body).slice(0, 200)} ${cpNow?.account}`);

cash0 = await on(cashId);
r = await post('expenses', { date: today, payFrom: rentAc._id, items: [{ account: rentAc._id, accountName: 'Shop Rent', amount: 10 }] });
ok('Pay Expense from an expense account is refused', r.status === 400 && r.body?.code === 'rows_rule', `${r.status} ${JSON.stringify(r.body)}`);
r = await post('expenses', { date: today, payFrom: cashId, items: [{ account: commission._id, accountName: 'Commission', amount: 10 }] });
ok('…and a row on an income account', r.status === 400 && r.body?.code === 'rows_rule', `${r.status} ${JSON.stringify(r.body)}`);
await made('expenses', { date: today, payFrom: cashId, items: [{ account: rentAc._id, accountName: 'Shop Rent', amount: 200 }, { account: rentAc._id, accountName: 'Shop Rent', amount: 50 }] }, 'Pay Expense 250 from Cash in two rows');
ok('…Cash down 250, rent up 250', (await on(cashId)) === cash0 - 250 && (await on(rentAc._id)) === 550, `${await on(cashId)} ${await on(rentAc._id)}`);
r = await post('incomes', { date: today, depositTo: bank._id, items: [{ account: rentAc._id, accountName: 'Shop Rent', amount: 10 }] });
ok('Incomes with an expense row is refused', r.status === 400 && r.body?.code === 'rows_rule', `${r.status} ${JSON.stringify(r.body)}`);
await made('incomes', { date: today, depositTo: bank._id, items: [{ account: commission._id, accountName: 'Commission', amount: 500 }] }, 'Incomes 500 into the bank');
ok('…commission 650 in all', (await on(commission._id)) === -650, await on(commission._id));

// Cheques: the purchase's CHQ-1 (issued, 5,000) became a Clearing Cheque row.
r = await post('cheques', { trader: supp._id, direction: 'received', chequeNo: 'HAND-1', amount: 5, status: 'open' });
ok('a cheque can’t be added by hand', r.status === 400 && r.body?.code === 'cheque_rule', `${r.status} ${JSON.stringify(r.body)}`);
const chq1 = (await all('cheques')).find(c => c.chequeNo === 'CHQ-1');
ok('the purchase’s cheque is a row: issued, 5,000, open, its invoice and supplier', chq1 && chq1.direction === 'issued' && chq1.amount === 5000 && chq1.status === 'open' && chq1.sourceType === 'purchase' && chq1.sourceCode === purchase.code && String(chq1.trader?._id || chq1.trader) === String(supp._id), JSON.stringify(chq1).slice(0, 400));
r = await put('cheques', chq1._id, { status: 'cleared' });
ok('clearing needs an account', r.status === 400 && r.body?.code === 'cheque_rule', `${r.status} ${JSON.stringify(r.body)}`);
r = await put('cheques', chq1._id, { status: 'cleared', bankAccount: rentAc._id });
ok('…a money account', r.status === 400 && r.body?.code === 'cheque_rule', `${r.status} ${JSON.stringify(r.body)}`);
r = await put('cheques', chq1._id, { amount: 1 });
ok('…its amount comes from the purchase', r.status === 400 && r.body?.code === 'cheque_rule', `${r.status} ${JSON.stringify(r.body)}`);
const bankBefore = await on(bank._id);
r = await put('cheques', chq1._id, { status: 'cleared', bankAccount: bank._id });
ok('cleared from the bank: Cheque Payable back to 0, bank down 5,000', r.status === 200 && (await on(A.cheque_payable)) === 0 && (await on(bank._id)) === bankBefore - 5000, `${r.status} ${JSON.stringify(r.body).slice(0, 200)} payable ${await on(A.cheque_payable)}`);
ok('…its encash date set', !!(await one('cheques', chq1._id))?.encashDate);
r = await put('cheques', chq1._id, { status: 'open' });
ok('a cleared cheque doesn’t change again', r.status === 400 && /already cleared/.test(r.body?.message || ''), `${r.status} ${JSON.stringify(r.body)}`);
r = await del('cheques', chq1._id);
ok('…nor is deleted', r.status === 400, `${r.status} ${JSON.stringify(r.body)}`);
r = await put('purchases', purchase._id, { payments: [{ account: bank._id, accountName: 'City Bank', amount: 4000, chequeNo: 'CHQ-1' }] });
ok('the purchase can’t change its cleared cheque', r.status === 400 && r.body?.code === 'cheque_rule', `${r.status} ${JSON.stringify(r.body)}`);
r = await del('purchases', purchase._id);
ok('…nor be deleted', r.status === 400 && r.body?.code === 'cheque_rule', `${r.status} ${JSON.stringify(r.body)}`);

const custBal0 = (await one('traders', cust._id))?.balance;
const pay = await made('trader-payments', { date: today, direction: 'received', trader: cust._id, account: bank._id, amount: 800, against: 'on_account', chequeNo: 'RCV-7' }, 'a customer pays 800 by cheque RCV-7');
const chq7 = (await all('cheques')).find(c => c.chequeNo === 'RCV-7');
ok('…a received cheque row, the money in Cheque on Clearing', chq7?.direction === 'received' && chq7?.sourceType === 'payment' && (await on(A.cheque_clearing, 'payment')) >= 800, JSON.stringify(chq7).slice(0, 300));
ok('…the customer owes 800 less', (await one('traders', cust._id))?.balance === custBal0 - 800, `${custBal0} → ${(await one('traders', cust._id))?.balance}`);
r = await put('cheques', chq7._id, { status: 'cancelled' });
ok('cancelled (bounced): the customer owes the 800 again', r.status === 200 && (await one('traders', cust._id))?.balance === custBal0, `${r.status} ${(await one('traders', cust._id))?.balance}`);
const pay2 = await made('trader-payments', { date: today, direction: 'received', trader: cust._id, account: bank._id, amount: 100, against: 'on_account', chequeNo: 'RCV-8' }, 'another 100 by cheque RCV-8');
r = await put('trader-payments', pay2._id, { chequeNo: '' });
ok('the payment edited to no cheque removes its open cheque row', r.status === 200 && !(await all('cheques')).some(c => c.chequeNo === 'RCV-8'), `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
await trial('HP-04 vouchers, transfers, expenses, incomes, cheques');

done();
