import mongoose, { Schema } from 'mongoose';
import { tenantScoped } from '../../functions/tenantScope.function.js';

/**
 * The Marketing widget's data (docs/marketing/EMAIL_SMS.md E21): settings, the
 * SMS account, contacts and groups, campaigns and who got each one, saved
 * messages and the daily totals its dashboard reads. Shared collections, every
 * document tenantScoped; removed with the project (projectLifecycle).
 *
 * Nothing here is ever in SiteWidgets: that document is read by mint.js on
 * customers' websites (E1a).
 */

const id = Schema.Types.ObjectId;

/* ------------------------------------------------------------ settings */

/** One per project, made when the widget is first set up. `status`: setup (not finished) → on ⇄ off; removed = no document's `added`. */
const settings = new Schema<any>(
	{
		status: { type: String, enum: ['setup', 'on', 'off', 'removed'], default: 'setup' },
		channels: { type: new Schema({ sms: { type: Boolean, default: true }, email: { type: Boolean, default: false } }, { _id: false }), default: () => ({}) },
		/**
		 * Email (ES-10): which of the project's email accounts campaigns go out through. The account itself is a
		 * MailAccount (Project → Email). `test.hash` ties the test to the server, login and address it was sent with.
		 */
		mail: {
			type: new Schema(
				{
					account: { type: id, ref: 'MailAccount', default: null },
					test: { type: new Schema({ ok: Boolean, message: String, at: Date, to: String, hash: String }, { _id: false }), default: null },
				},
				{ _id: false }
			),
			default: () => ({}),
		},
		/** What messages say the business is, where its clock is and when marketing may go out. */
		business: {
			type: new Schema({ name: { type: String, trim: true, maxlength: 80, default: '' }, address: { type: String, trim: true, maxlength: 300, default: '' }, timeZone: { type: String, default: '' } }, { _id: false }),
			default: () => ({}),
		},
		rules: {
			type: new Schema(
				{
					/** Sending hours in the business's time zone: from ≤ now < to. */
					from: { type: Number, min: 0, max: 23, default: 9 },
					to: { type: Number, min: 1, max: 24, default: 21 },
					/** People who got a campaign in the last 24 hours are left out (E16) — the switch new campaigns start with. */
					skipRecent: { type: Boolean, default: true },
					/** SMS a month at most (0: no limit). */
					monthlyLimit: { type: Number, min: 0, default: 0 },
					/** The word before the stop link. */
					stopWord: { type: String, trim: true, maxlength: 20, default: 'Stop' },
				},
				{ _id: false }
			),
			default: () => ({}),
		},
		/** How emails look (ES-12, marketing/email/brand.ts): only what this project set itself; the rest is its email design's. */
		brand: { type: Schema.Types.Mixed, default: undefined },
		/** The country numbers without a country code belong to, one of those it sends to; '' = the first account's first. */
		home: { type: String, default: '' },
		/** Extra details contacts have (an import's columns): key → label. */
		details: { type: [new Schema({ key: String, label: String }, { _id: false })], default: [] },
		/** Pages whose records are kept as contacts (ES-09). */
		sources: {
			type: [
				new Schema(
					{
						route: String,
						title: String,
						fields: { type: new Schema({ name: String, phone: String, email: String }, { _id: false }), default: () => ({}) },
						details: { type: [new Schema({ key: String, from: String }, { _id: false })], default: [] },
						group: { type: id, default: null },
						/** The owner said these people agreed to hear from them. */
						agreed: { type: Boolean, default: false },
						/** Records changed after this are read next. */
						syncedTo: { type: Date, default: null },
						lastAt: { type: Date, default: null },
						lastError: { type: String, default: '' },
						people: { type: Number, default: 0 },
						skipped: { type: Number, default: 0 },
					},
					{ timestamps: false }
				),
			],
			default: [],
		},
		turnedOnAt: Date,
		turnedOnBy: String,
	},
	{ timestamps: true, minimize: false }
);
settings.plugin(tenantScoped);
settings.index({ organization: 1, project: 1 }, { unique: true });
export const MarketingSettings = mongoose.model<any>('MarketingSettings', settings, 'marketingsettings');

/* ------------------------------------------------------ the SMS account */

/**
 * A project's own accounts with SMS gateways, one per gateway: secret keys sealed and never sent back (as couriers',
 * docs/couriers CR3). A country is in one account's `countries` at most: that's the one its numbers go through (ES-15).
 */
const connection = new Schema<any>(
	{
		channel: { type: String, enum: ['sms'], default: 'sms' },
		gateway: { type: String, required: true },
		/** The countries this account sends to (ISO codes). */
		countries: { type: [String], default: [] },
		credentials: { type: Map, of: String, select: false, default: () => ({}) },
		public: { type: Map, of: String, default: () => ({}) },
		/** A gateway the owner filled in themself (ES-16, gateways/own.ts): its request, and what its yes looks like. Keys are in `credentials`. */
		own: { type: Schema.Types.Mixed, default: undefined },
		/** What one SMS costs the business: per country, and `price` for those without one of their own (accounts from before ES-15). */
		price: { type: Number, min: 0, default: 0 },
		prices: { type: Schema.Types.Mixed, default: undefined },
		currency: { type: String, default: '' },
		/** The last test SMS: `keysHash` ties it to the keys and sender it was sent with. */
		test: { type: new Schema({ ok: Boolean, message: String, at: Date, to: String, keysHash: String, /** An own gateway's answer, and for which request. */ status: Number, answer: String, asked: String }, { _id: false }), default: null },
		balance: { type: new Schema({ amount: Number, at: Date, error: String }, { _id: false }), default: null },
		/** This server's address as the gateway was given it, for delivery reports and answers; its signature covers it. */
		hooks: { type: String, default: '' },
		/** Whether answers (STOP) reach us: gateways/types.ts Replies. */
		replies: { type: new Schema({ state: String, message: String }, { _id: false }), default: undefined },
		connectedBy: String,
	},
	{ timestamps: true, minimize: false }
);
connection.plugin(tenantScoped);
connection.index({ organization: 1, project: 1, channel: 1, gateway: 1 }, { unique: true });
export const MessagingConnection = mongoose.model<any>('MessagingConnection', connection, 'messagingconnections');

/* ------------------------------------------------- contacts and groups */

/**
 * Whether a channel may be used for someone (E15): yes, `off` (they unsubscribed — never undone by an import), `none`
 * (hasn't agreed), `bounced` (email only: the address doesn't exist — until it's changed).
 */
export const CONSENT = ['yes', 'off', 'none', 'bounced'] as const;
const consent = () => ({
	type: new Schema({ can: { type: String, enum: CONSENT, default: 'yes' }, at: Date, how: String }, { _id: false }),
	default: () => ({ can: 'yes' }),
});

const contact = new Schema<any>(
	{
		name: { type: String, trim: true, maxlength: 120, default: '' },
		/** +8801XXXXXXXXX — absent, never '', so the unique index only holds real ones. */
		phone: { type: String, trim: true },
		email: { type: String, trim: true, lowercase: true, maxlength: 255 },
		country: { type: String, default: '' },
		details: { type: Schema.Types.Mixed, default: () => ({}) },
		groups: { type: [id], default: [] },
		sms: consent(),
		mail: consent(),
		/** How they came: typed, import, page, form, api. */
		source: { type: new Schema({ how: String, route: String, record: id, file: String }, { _id: false }), default: () => ({ how: 'typed' }) },
		/**
		 * They typed their address in the Sign-up form (ES-14) and were sent a button to confirm it: its code, for which
		 * address, what they typed, when the last of `n` emails since `from` went, and when they pressed it.
		 */
		asked: { type: new Schema({ code: String, email: String, name: String, group: id, at: Date, from: Date, n: Number, done: Date }, { _id: false }), default: undefined },
		lastSmsAt: Date,
		lastMailAt: Date,
		/** The last campaign email they opened, as far as can be told, and the last link of any campaign. */
		lastOpenAt: Date,
		lastClickAt: Date,
		/** Deleted by the business after they unsubscribed: kept, out of sight, so importing them again can't message them. */
		deleted: Boolean,
	},
	{ timestamps: true, minimize: false }
);
contact.plugin(tenantScoped);
contact.index({ project: 1, phone: 1 }, { unique: true, partialFilterExpression: { phone: { $type: 'string' } } });
contact.index({ project: 1, email: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } });
contact.index({ project: 1, groups: 1 });
contact.index({ project: 1, createdAt: -1 });
contact.index({ 'asked.code': 1 }, { sparse: true });
export const MarketingContact = mongoose.model<any>('MarketingContact', contact, 'marketingcontacts');

const group = new Schema<any>(
	{
		name: { type: String, trim: true, required: true, maxlength: 80 },
		/** hand: people are put in it. auto: whoever matches the rules. */
		kind: { type: String, enum: ['hand', 'auto'], default: 'hand' },
		match: { type: String, enum: ['all', 'any'], default: 'all' },
		rules: { type: [new Schema({ field: String, op: String, value: Schema.Types.Mixed }, { _id: false })], default: [] },
	},
	{ timestamps: true }
);
group.plugin(tenantScoped);
group.index({ organization: 1, project: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
export const MarketingGroup = mongoose.model<any>('MarketingGroup', group, 'marketinggroups');

/* ----------------------------------------------------------- campaigns */

export const CAMPAIGN_STATUS = ['draft', 'scheduled', 'sending', 'paused', 'sent', 'stopped'] as const;

const campaign = new Schema<any>(
	{
		channel: { type: String, enum: ['sms', 'email'], default: 'sms' },
		name: { type: String, trim: true, maxlength: 120, default: '' },
		status: { type: String, enum: CAMPAIGN_STATUS, default: 'draft' },
		/** Who (E4): everyone, or the people in any of `groups` — minus `exclude`. */
		everyone: { type: Boolean, default: false },
		groups: { type: [id], default: [] },
		exclude: { type: [id], default: [] },
		/** The SMS. */
		text: { type: String, maxlength: 2000, default: '' },
		/**
		 * The email (ES-13): its own copy of a design (marketing/email/types.ts EmailDoc; absent until one is picked). `rev`
		 * goes up with every change to it, so two people can't lose each other's work. Read lists without `design`.
		 */
		subject: { type: String, trim: true, maxlength: 200, default: '' },
		preview: { type: String, trim: true, maxlength: 200, default: '' },
		design: { type: Schema.Types.Mixed, default: undefined },
		rev: { type: Number, default: 0 },
		mailBy: { type: String, default: '' },
		/** The look and the sender when it was sent off: what was checked is what goes out, whatever changes meanwhile. */
		brand: { type: Schema.Types.Mixed, default: undefined },
		from: { type: new Schema({ name: String, address: String }, { _id: false }), default: undefined },
		/** When: null = now. */
		at: { type: Date, default: null },
		skipRecent: { type: Boolean, default: true },
		/** When it starts (scheduled); nothing goes out before `retryAt` (hours, a gateway that didn't answer). */
		sendAt: { type: Date, default: null },
		retryAt: { type: Date, default: null },
		tries: { type: Number, default: 0 },
		/** The recipients are being listed / are all listed. */
		listed: { type: Boolean, default: false },
		startedAt: Date,
		finishedAt: Date,
		/** Why it's paused or stopped, or what it's waiting for — in words. */
		reason: { type: String, default: '' },
		counts: {
			type: new Schema(
				Object.fromEntries(['people', 'sent', 'failed', 'unsure', 'skipped', 'parts', 'opened', 'clicked', 'clicks', 'stopped', 'delivered', 'undelivered'].map(k => [k, { type: Number, default: 0 }])),
				{ _id: false }
			),
			default: () => ({}),
		},
		/** What was expected when it was scheduled: people, SMS, cost. */
		estimate: { type: Schema.Types.Mixed, default: null },
		/** Before ES-15: one price for everyone. */
		price: { type: Number, default: 0 },
		currency: { type: String, default: '' },
		/** What an SMS to each country cost when it was sent off: { US: { gateway, price, currency } }. */
		routes: { type: Schema.Types.Mixed, default: undefined },
		/** What it has cost so far, by currency. */
		spent: { type: Schema.Types.Mixed, default: undefined },
		/** Carried on after a pause: what went out before says nothing about now. */
		resumedAt: Date,
		/** The addresses in it, in order; a recipient's link n is <code><n> (E7). */
		links: { type: [new Schema({ url: String, clicks: { type: Number, default: 0 }, people: { type: Number, default: 0 } }, { _id: false })], default: [] },
		/** The code in test messages: its links work like a person's, and are never counted. */
		testCode: String,
		/** It already stopped once because a tenth failed (E18). */
		checked: { type: Boolean, default: false },
		/** Someone who can't send asked a manager to. */
		askedBy: { type: String, default: '' },
		askedAt: Date,
		createdBy: { type: id, ref: 'TenantUser' },
		createdByName: String,
		/** Who sent or scheduled it: told when it ends or stops. */
		scheduledBy: String,
		sender: { type: id, ref: 'TenantUser' },
	},
	{ timestamps: true, minimize: false }
);
campaign.plugin(tenantScoped);
campaign.index({ project: 1, createdAt: -1 });
campaign.index({ status: 1, sendAt: 1 });
campaign.index({ testCode: 1 }, { sparse: true });
export const MarketingCampaign = mongoose.model<any>('MarketingCampaign', campaign, 'marketingcampaigns');

/**
 * One person of one campaign (E14): pending → sending (claimed by a server) → sent / failed / unsure (the gateway
 * didn't say; never sent again by itself) / skipped. `code` is the 8 characters of their stop link; their link n is
 * the code and the number n, and the picture that says an email was opened is the code and `o`.
 */
const recipient = new Schema<any>(
	{
		campaign: { type: id, required: true },
		contact: { type: id, required: true },
		/** Absent: sms. */
		channel: { type: String, enum: ['sms', 'email'] },
		name: { type: String, default: '' },
		/** Their number, or their email address. */
		to: { type: String, required: true },
		code: { type: String, required: true },
		state: { type: String, enum: ['pending', 'sending', 'sent', 'failed', 'unsure', 'skipped'], default: 'pending' },
		claim: String,
		claimedAt: Date,
		/** Email goes one at a time: when this one began to leave. Claimed without it, nothing was sent. */
		leftAt: Date,
		/** "Try later" from their mail server: how often, and not before when. */
		tries: { type: Number, default: undefined },
		notBefore: Date,
		/** The email account it went through: what its hourly and daily limits are counted by. */
		account: { type: id },
		parts: { type: Number, default: 0 },
		reason: { type: String, default: '' },
		gatewayId: { type: String, default: '' },
		/** Which gateway took it, and where the number is (rules.ts placeOf). Absent before ES-15: BulkSMSBD, Bangladesh. */
		gateway: String,
		place: String,
		sentAt: Date,
		/** What the gateway said came of it, where it says: on the phone, or why not. */
		delivery: { type: String, enum: ['delivered', 'undelivered'] },
		deliveredAt: Date,
		undelivered: String,
		/** They opened the email, as far as can be told (E17). */
		openedAt: Date,
		clickedAt: Date,
		/** The links they opened, by number. */
		opened: { type: [Number], default: undefined },
		stoppedAt: Date,
	},
	{ timestamps: { createdAt: true, updatedAt: false } }
);
recipient.plugin(tenantScoped);
recipient.index({ code: 1 }, { unique: true });
recipient.index({ campaign: 1, contact: 1 }, { unique: true });
recipient.index({ campaign: 1, state: 1, place: 1 });
recipient.index({ contact: 1, createdAt: -1 });
recipient.index({ claim: 1 }, { sparse: true });
/** Someone answered STOP: the last SMS we sent that number. */
recipient.index({ project: 1, to: 1, sentAt: -1 });
recipient.index({ account: 1, sentAt: 1 }, { partialFilterExpression: { account: { $exists: true } } });
export const CampaignRecipient = mongoose.model<any>('CampaignRecipient', recipient, 'campaignrecipients');

/* ------------------------------------------- saved messages and totals */

const template = new Schema<any>(
	{ channel: { type: String, enum: ['sms'], default: 'sms' }, name: { type: String, trim: true, required: true, maxlength: 80 }, text: { type: String, required: true, maxlength: 2000 } },
	{ timestamps: true }
);
template.plugin(tenantScoped);
template.index({ project: 1, updatedAt: -1 });
export const MarketingTemplate = mongoose.model<any>('MarketingTemplate', template, 'marketingtemplates');

/** A saved email (ES-12): `design` is marketing/email/types.ts EmailDoc, checked on every save; `rev` goes up with each. */
const email = new Schema<any>(
	{
		name: { type: String, trim: true, required: true, maxlength: 80 },
		subject: { type: String, trim: true, maxlength: 200, default: '' },
		preview: { type: String, trim: true, maxlength: 200, default: '' },
		design: { type: Schema.Types.Mixed, required: true },
		rev: { type: Number, default: 1 },
		updatedBy: { type: String, default: '' },
	},
	{ timestamps: true, minimize: false }
);
email.plugin(tenantScoped);
email.index({ project: 1, updatedAt: -1 });
export const MarketingEmail = mongoose.model<any>('MarketingEmail', email, 'marketingemails');

/** A section kept to use again (§23): `row` is marketing/email/types.ts Row, checked when it's saved. */
const section = new Schema<any>({ name: { type: String, trim: true, required: true, maxlength: 80 }, row: { type: Schema.Types.Mixed, required: true }, by: { type: String, default: '' } }, { timestamps: true, minimize: false });
section.plugin(tenantScoped);
section.index({ project: 1, createdAt: -1 });
export const MarketingSection = mongoose.model<any>('MarketingSection', section, 'marketingsections');

/** An email as it was (§23): `of` is the saved email or the campaign. Gone after 90 days, or with what it's of. */
const version = new Schema<any>(
	{
		of: { type: id, required: true },
		subject: { type: String, default: '' },
		preview: { type: String, default: '' },
		design: { type: Schema.Types.Mixed, required: true },
		/** Who made it like this, and when. */
		by: { type: String, default: '' },
		savedAt: { type: Date, required: true },
	},
	{ timestamps: { createdAt: true, updatedAt: false }, minimize: false }
);
version.plugin(tenantScoped);
version.index({ of: 1, savedAt: -1 });
version.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60, name: 'ttl_90d' });
export const MarketingVersion = mongoose.model<any>('MarketingVersion', version, 'marketingversions');

/** One day (in the business's time zone) of a project's marketing, added to as things happen — what the dashboard reads. */
export const SMS_KEYS = ['messages', 'parts', 'cost', 'failed', 'unsure', 'clicked', 'clicks', 'stopped', 'tests', 'delivered', 'undelivered'] as const;
export const MAIL_KEYS = ['emails', 'mailFailed', 'mailUnsure', 'opened', 'mailClicked', 'mailClicks', 'unsubscribed'] as const;
export const DAY_KEYS = [...SMS_KEYS, ...MAIL_KEYS, 'added'] as const;
/** `cost` is taka from before ES-15; since then it's `spent`, by currency. */
const day = new Schema<any>({ day: { type: String, required: true }, spent: { type: Schema.Types.Mixed, default: undefined }, ...Object.fromEntries(DAY_KEYS.map(k => [k, { type: Number, default: 0 }])) }, { timestamps: false });
day.plugin(tenantScoped);
day.index({ organization: 1, project: 1, day: 1 }, { unique: true });
export const MarketingDay = mongoose.model<any>('MarketingDay', day, 'marketingdays');

/** Everything a project holds here (projectLifecycle removes it; Settings → Delete marketing data too). */
export const MARKETING_MODELS = [MarketingSettings, MessagingConnection, MarketingContact, MarketingGroup, MarketingCampaign, CampaignRecipient, MarketingTemplate, MarketingEmail, MarketingSection, MarketingVersion, MarketingDay];
