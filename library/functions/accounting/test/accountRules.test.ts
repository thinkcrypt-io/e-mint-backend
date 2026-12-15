// The engine module loads mongoose models lazily; only its pure rules are exercised here.
jest.mock('../../accountingPanel.function', () => ({ isAccountingProject: () => true }));
import { accountShape, groupFor } from '../engine';

/** HK parity HP-03 (docs/accounting/HK_PARITY.md C16): what every route's account save must meet. */

const make = (after: any, opts: any = {}) => accountShape('create', null, after, { givenGroup: !!after.group, ...opts });

describe('C16 create', () => {
	it('works the group out when none was sent', () => {
		expect(make({ type: 'expense', name: 'Rent', group: undefined })).toEqual({ group: 'expense' });
		expect(make({ type: 'liability', name: 'Loan' })).toEqual({ group: 'payable' });
		expect(make({ type: 'asset', name: 'City Bank' })).toEqual({ group: 'bank' });
		expect(groupFor('asset', 'bKash Agent')).toBe('mobile_bank');
		expect(groupFor('income', 'Rent in')).toBe('income');
	});
	it('refuses a group of another type, in words', () => {
		expect(() => make({ type: 'expense', group: 'cash', name: 'X' })).toThrow('cash isn’t an expense group. An expense account goes in expense, purchase, cost of sales, inventory expense.');
		expect(() => make({ type: 'equity', group: 'equity', name: 'X' })).toThrow(/asset, liability, income or expense/);
	});
	it('asks a Mobile Bank for its cashout charge, from 0 to 100', () => {
		expect(() => make({ type: 'asset', group: 'mobile_bank', name: 'bKash' })).toThrow(/cashout charge/);
		expect(() => make({ type: 'asset', group: 'mobile_bank', name: 'bKash', cashoutCharge: 120 })).toThrow(/0 to 100/);
		expect(make({ type: 'asset', group: 'mobile_bank', name: 'bKash', cashoutCharge: 1.85 })).toEqual({});
		expect(make({ type: 'asset', group: 'mobile_bank', name: 'bKash', cashoutCharge: 0 })).toEqual({});
	});
	it('clears a charge on any other group', () => expect(make({ type: 'asset', group: 'bank', name: 'City', cashoutCharge: 2 })).toEqual({ cashoutCharge: null }));
	it('a sub-account takes its parent’s type and group', () => {
		const parent = { name: 'Petty Cash', type: 'asset', group: 'cash' };
		expect(make({ type: 'asset', name: 'Till 2' }, { parent })).toEqual({ type: 'asset', group: 'cash' });
		expect(() => make({ type: 'asset', group: 'bank', name: 'Till 2' }, { parent })).toThrow(/stays in its parent’s group/);
	});
});

describe('C16 update', () => {
	const bank = { _id: 'a1', name: 'City Bank', type: 'asset', group: 'bank', openingBalance: 100000, openingDate: '2026-12-01T00:00:00.000Z' };
	const edit = (after: any, opts: any = {}) => accountShape('update', bank, { ...bank, ...after }, { givenGroup: false, ...opts });
	it('renames and changes the description freely', () => expect(edit({ name: 'City Bank PLC', description: 'Main' })).toEqual({}));
	it('keeps type, group and opening balance fixed', () => {
		expect(() => edit({ type: 'expense' })).toThrow('Its type can’t change once the account exists.');
		expect(() => edit({ group: 'cash' })).toThrow(/Its group/);
		expect(() => edit({ openingBalance: 5 })).toThrow(/Its opening balance/);
		expect(() => edit({ openingDate: '2026-12-02T00:00:00.000Z' })).toThrow(/Its opening date/);
		expect(edit({ openingDate: new Date('2026-12-01T00:00:00.000Z') })).toEqual({});
	});
	it('a new parent must be in the same group', () => expect(() => edit({}, { parent: { name: 'Petty Cash', group: 'cash' } })).toThrow(/stays in its parent’s group/));
	it('an old Mobile Bank without a charge can still be renamed', () =>
		expect(accountShape('update', { name: 'bKash', type: 'asset', group: 'mobile_bank' }, { name: 'bKash 2', type: 'asset', group: 'mobile_bank' }, { givenGroup: false })).toEqual({}));
});
