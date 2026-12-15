import mongoose, { Schema } from 'mongoose';
import { businessSchema } from '../../functions/business.function.js';

/**
 * A workspace inside an organization (docs/multi-tenancy, D3): its own built
 * models, pages, sidebar, dashboard, MCP keys and public API. `type: 'website'`
 * projects are seeded with the website kit (D13). `publicSlug` is global — it
 * names the project in the panel's addresses (`/<publicSlug>/<page>`); on the
 * public API its `apiKey` does (`/public/api/<route>?apiKey=…`, docs/api-builder D14).
 */
/**
 * `api` (docs/templates TD2): a project whose workspace leads with its public API.
 * `ecommerce` (docs/ecommerce EC1): a store — set up by its wizard, with POS, orders and returns; an app otherwise.
 * `accounting` (docs/accounting D1): a set of books (DiziCashier-style); its panel logins sign in at mint-accounting.
 */
export const PROJECT_TYPES = ['app', 'website', 'api', 'ecommerce', 'accounting'] as const;
/**
 * A website project's edition (docs/seo-panel D1): `seo` = an existing site connected for SEO and analytics only. Its
 * panel logins sign in at the SEO panel (mint-seo, `app: 'seo'`), behind a setup gate. Not a `type`, so every website
 * code path keeps working. `hades` = an app project that is a Hades, the AI employee (docs/hades-panel): its chatbot is
 * on from the start and its customers use the Hades panel (mint-hades).
 */
export const PROJECT_EDITIONS = ['seo', 'hades'] as const;
/** Whose media library a project uses (WO-23): its own, or the organization's shared one. */
export const MEDIA_SCOPES = ['project', 'organization'] as const;

const schema = new Schema<any>(
	{
		organization: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
		name: { type: String, required: true, trim: true, maxlength: 80 },
		slug: { type: String, required: true, trim: true, lowercase: true },
		publicSlug: { type: String, required: true, unique: true, trim: true, lowercase: true },
		/**
		 * Addresses it had before (docs/spaces SP-07): kept so old links — payment webhooks, panel and site addresses,
		 * <old>.mintapp.dev — still find it, and so no other project can take them. `addressChangedAt`: the last change,
		 * at most one every ADDRESS_CHANGE_DAYS.
		 */
		previousSlugs: { type: [String], default: undefined, index: true },
		addressChangedAt: { type: Date },
		/** Names the project on the public API (docs/api-builder D14): `mint_pk_…`, fine in a website's code. */
		apiKey: { type: String, trim: true },
		type: { type: String, enum: PROJECT_TYPES, default: 'app' },
		/** `seo` (website projects) for the SEO panel (docs/seo-panel D1); `hades` (app projects) for Hades (docs/hades-panel). */
		edition: { type: String, enum: PROJECT_EDITIONS, default: undefined },
		description: { type: String, trim: true, maxlength: 500 },
		icon: { type: String, trim: true },
		color: { type: String, trim: true },
		/** The panel apps' theme for this project's logins (a palettes.ts id); `panelThemeLocked` makes it the only one. */
		panelTheme: { type: String, trim: true },
		panelThemeLocked: { type: Boolean, default: false },
		/** Website projects: the site's domains (analytics origin check, CORS). */
		domains: { type: [String], default: undefined },
		mediaScope: { type: String, enum: MEDIA_SCOPES, default: 'project' },
		/** Before WO-38, a website's tags, code, SEO, redirects and headers. Now in WebsiteSettings (copied over on first read); no longer written. */
		site: { type: Schema.Types.Mixed, default: undefined },
		/** The template it was built from (docs/templates T-03): which version, and the answers given. */
		template: {
			type: new Schema(
				{
					template: { type: Schema.Types.ObjectId, ref: 'ProjectTemplate' },
					key: String,
					version: Number,
					appliedAt: Date,
					answers: { type: Schema.Types.Mixed, default: {} },
					/** A website template's starter code (T-10), placeholders filled: { repoUrl, framework, deployUrl, env[] }. */
					starter: { type: Schema.Types.Mixed, default: undefined },
				},
				{ _id: false }
			),
			default: undefined,
		},
		/** An accounting project's books (docs/accounting AC-02): installed in the background when it is made. */
		books: {
			type: new Schema(
				{
					status: { type: String, enum: ['building', 'ready', 'failed'] },
					version: Number,
					startedAt: Date,
					finishedAt: Date,
					error: String,
					problems: [String],
				},
				{ _id: false }
			),
			default: undefined,
		},
		/** A template being applied from Get started (T-14): built in the background, the panel polls this. */
		applying: {
			type: new Schema(
				{
					template: { type: Schema.Types.ObjectId, ref: 'ProjectTemplate' },
					key: String,
					name: String,
					status: { type: String, enum: ['building', 'ready', 'failed'] },
					startedAt: Date,
					finishedAt: Date,
					result: Schema.Types.Mixed,
					error: String,
					problems: [String],
				},
				{ _id: false }
			),
			default: undefined,
		},
		/** The template's setup guide as a checklist the project's dashboard shows (T-14 ticks it). */
		setup: {
			type: new Schema(
				{
					steps: [{ _id: false, title: String, body: String, page: String, done: { type: Boolean, default: false } }],
					faq: [{ _id: false, q: String, a: String }],
				},
				{ _id: false }
			),
			default: undefined,
		},
		/**
		 * A template preview in the sandbox (docs/templates T-04): deleted at `expiresAt`; opened with a single-use ticket.
		 * Built in the background: `building` → `ready` (with what was built) or `failed` (with why; nothing else kept).
		 */
		preview: {
			type: new Schema(
				{
					template: { type: Schema.Types.ObjectId, ref: 'ProjectTemplate' },
					from: { type: String, enum: ['draft', 'published'] },
					status: { type: String, enum: ['building', 'ready', 'failed'] },
					builtAt: Date,
					result: Schema.Types.Mixed,
					error: String,
					problems: [String],
					expiresAt: Date,
					ticketHash: String,
					ticketExpiresAt: Date,
					createdBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
				},
				{ _id: false }
			),
			default: undefined,
		},
		/** Its business details (docs/pdf-templates D14) — copied from the organization when it's made; unset on older projects, which show the organization's. */
		business: { type: businessSchema(), default: undefined },
		/** Talking about records (WO-49): the Comments tab on record pages, and @mentions in it. Both on unless turned off in Project settings. */
		collaboration: {
			type: new Schema({ comments: { type: Boolean, default: true }, mentions: { type: Boolean, default: true } }, { _id: false }),
			default: undefined,
		},
		/** The chatbot (docs/chatbot D1): turned on per project by the super admin; until then the Chatbot page is locked. */
		chatbotEnabled: { type: Boolean, default: false },
		isActive: { type: Boolean, default: true },
		createdBy: { type: Schema.Types.ObjectId, ref: 'TenantUser' },
	},
	{ timestamps: true }
);
schema.index({ organization: 1, slug: 1 }, { unique: true });
schema.index({ apiKey: 1 }, { unique: true, sparse: true });
schema.index({ 'preview.ticketHash': 1 }, { sparse: true });
schema.index({ 'preview.expiresAt': 1 }, { sparse: true });

export default mongoose.model<any>('TenantProject', schema, 'tenantprojects');
