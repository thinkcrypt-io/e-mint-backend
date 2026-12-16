import { SettingsType } from '../../types/_index.js';

/**
 * The super admin's two Hades lists (docs/hades-panel HD-30): every country (`hades-countries`) and everyone who has
 * a Hades (`hades-signups`, rows put together by library/functions/hadesSignups.function.ts).
 */

const activeFilter = { name: 'active', type: 'boolean' as const, label: 'Offered', title: 'Filter by offered' };

/* ------------------------------------------------------------- countries */

export const hadesCountrySettings: SettingsType<any> = {
	name: {
		title: 'Country',
		type: 'string',
		search: true,
		edit: true,
		required: true,
		trim: true,
		schema: { default: true, sort: true, tableType: 'image-text', imageKey: 'flagUrl' },
	},
	flag: { title: 'Flag', type: 'string', edit: true, trim: true, schema: { default: true } },
	dialCode: {
		title: 'Phone extension',
		type: 'string',
		search: true,
		edit: true,
		required: true,
		trim: true,
		schema: { default: true, sort: true, helperText: 'With the plus, e.g. +880.' },
	},
	code: { title: 'Code', type: 'string', search: true, schema: { default: true, sort: true } },
	code3: { title: '3-letter code', type: 'string', search: true, schema: { default: true } },
	flagUrl: { title: 'Flag picture', type: 'string', edit: true, trim: true, schema: { helperText: 'The address of the flag’s picture.' } },
	priority: {
		title: 'Shown first',
		type: 'number',
		edit: true,
		schema: { type: 'number', default: true, sort: true, helperText: 'Higher shows at the top of the sign-up list; the rest follow by name.' },
	},
	active: {
		title: 'Offered',
		type: 'boolean',
		edit: true,
		filter: activeFilter,
		schema: { default: true, sort: true, helperText: 'Off: not in the Hades sign-up list.' },
	},
};

export const hadesCountryConfig = {
	fields: ['name', 'flag', 'dialCode', 'code', 'code3', 'flagUrl', 'priority', 'active'],
	table: ['name', 'flag', 'dialCode', 'code', 'code3', 'priority', 'active'],
	form: [{ sectionTitle: 'Country', fields: ['name', ['dialCode', 'flag'], 'flagUrl', ['priority', 'active']] }],
	route: {
		title: 'Countries',
		path: 'hades-countries',
		menu: [
			{ type: 'view-modal', title: 'View', fields: ['name', 'flag', 'dialCode', 'code', 'code3', 'flagUrl', 'priority', 'active'] },
			{ type: 'edit-modal', title: 'Edit', layout: [{ sectionTitle: 'Country', fields: ['name', ['dialCode', 'flag'], 'flagUrl', ['priority', 'active']] }] },
		],
	},
};

/* -------------------------------------------------------------- sign-ups */

// Columns put together from other records: shown, never sorted or filtered on.
const shown = (title: string, type: 'string' | 'boolean' | 'date' = 'string', inTable = true): any => ({
	title,
	type,
	schema: { ...(inTable && { default: true }), ...(type === 'date' && { type: 'date', tableType: 'date-only' }) },
});

export const hadesSignupSettings: SettingsType<any> = {
	name: { title: 'Name', type: 'string', search: true, schema: { default: true, sort: true } },
	email: { title: 'Email', type: 'string', search: true, schema: { default: true, sort: true } },
	organization: shown('Business'),
	country: shown('Country'),
	dialCode: shown('Phone extension', 'string', false),
	project: shown('Hades'),
	setup: shown('Setup'),
	live: shown('Live', 'boolean'),
	website: shown('Website', 'string', false),
	about: shown('About the business', 'string', false),
	industry: shown('Industry', 'string', false),
	heardFrom: shown('Heard from', 'string', false),
	phone: shown('Phone', 'string', false),
	signedUpOn: shown('Signed up on', 'string', false),
	emailVerified: {
		title: 'Email verified',
		type: 'boolean',
		filter: { name: 'emailVerified', type: 'boolean', label: 'Email verified', title: 'Filter by email verified' },
		schema: { default: true, sort: true },
	},
	lastActiveAt: shown('Last active', 'date'),
	isActive: {
		title: 'Active',
		type: 'boolean',
		edit: true,
		filter: { name: 'isActive', type: 'boolean', label: 'Active', title: 'Filter by active' },
		schema: { default: true, sort: true, helperText: 'Switched off: signed out, and can’t sign in.' },
	},
	createdAt: {
		title: 'Signed up',
		type: 'date',
		sort: true,
		filter: { name: 'createdAt', type: 'date', label: 'Signed up', title: 'Filter by sign-up date' },
		schema: { type: 'date', tableType: 'date-only', default: true, sort: true },
	},
};

const SIGNUP_VIEW = [
	'name', 'email', 'phone', 'organization', 'country', 'dialCode', 'industry', 'heardFrom', 'project', 'setup', 'live',
	'website', 'about', 'signedUpOn', 'emailVerified', 'isActive', 'lastActiveAt', 'createdAt',
];

export const hadesSignupConfig = {
	fields: SIGNUP_VIEW,
	table: ['name', 'email', 'organization', 'country', 'project', 'setup', 'live', 'emailVerified', 'lastActiveAt', 'isActive', 'createdAt'],
	form: [{ sectionTitle: 'Sign-up', fields: ['isActive'] }],
	route: {
		title: 'Hades sign-ups',
		path: 'hades-signups',
		menu: [
			{ type: 'view-modal', title: 'View', fields: SIGNUP_VIEW },
			{ type: 'edit-modal', title: 'Edit', layout: [{ sectionTitle: 'Sign-up', fields: ['isActive'] }] },
		],
	},
};
