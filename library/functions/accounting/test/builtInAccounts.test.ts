// The engine module loads mongoose models lazily; only the pure rule is exercised here.
jest.mock('../../accountingPanel.function', () => ({ isAccountingProject: () => true }));
import { builtInAccountRules } from '../engine';

const petty = { _id: 'a1', name: 'Petty Cash', systemKey: 'petty_cash', type: 'asset', group: 'cash', isActive: true };
const mine = { _id: 'a2', name: 'City Bank', type: 'asset', group: 'bank', isActive: true };

describe('built-in accounts are pre-built and fixed (HK_PARITY C16)', () => {
	it('can be renamed', () => expect(() => builtInAccountRules('update', petty, { ...petty, name: 'Cash Box' })).not.toThrow());
	it("can't be deleted", () => expect(() => builtInAccountRules('delete', petty, null)).toThrow(/can't be deleted/));
	it("can't be retyped, regrouped or unmarked", () => {
		expect(() => builtInAccountRules('update', petty, { ...petty, type: 'expense' })).toThrow(/only its name/);
		expect(() => builtInAccountRules('update', petty, { ...petty, group: 'bank' })).toThrow(/only its name/);
		expect(() => builtInAccountRules('update', petty, { ...petty, systemKey: '' })).toThrow(/only its name/);
	});
	it("can't be turned off", () => expect(() => builtInAccountRules('update', petty, { ...petty, isActive: false })).toThrow(/turned off/));
	it('no new or existing own account can claim a system key', () => {
		expect(() => builtInAccountRules('create', null, { name: 'X', systemKey: 'sales' })).toThrow();
		expect(() => builtInAccountRules('update', mine, { ...mine, systemKey: 'sales' })).toThrow();
	});
	it('own accounts are left alone', () => {
		expect(() => builtInAccountRules('create', null, mine)).not.toThrow();
		expect(() => builtInAccountRules('delete', mine, null)).not.toThrow();
	});
});
