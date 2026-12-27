import mongoose, { Schema } from 'mongoose';
import { tenantScoped } from '../../functions/tenantScope.function.js';
import { forgetsScopeReads } from '../../functions/scopeReads.function.js';

/** The unique index on super-admin models' collections (tenantIndexes.function.ts replaces the old global one). */
export const PLATFORM_COLLECTION_INDEX = 'collectionName_platform';

/**
 * A Mongoose model built in the admin's model builder instead of in code.
 *
 * On boot, and whenever one changes, each active definition is compiled into
 * a real Mongoose model (`name`, over `collectionName`) and gets an admin
 * route at `/admin/api/<route>` built by the same `defineRoutes` every code
 * model uses — see library/functions/dynamicModels.function.ts.
 *
 * `name`, `route` and `collectionName` are fixed at creation: the collection
 * holds the data, and other models reference this one by `name` (`ref`), so
 * renaming either would orphan something. `title` is free to change.
 */

const fieldSchema = new Schema<any>(
	{
		key: { type: String, required: true, trim: true },
		label: { type: String, trim: true },
		kind: { type: String, required: true },
		required: { type: Boolean, default: false },
		unique: { type: Boolean, default: false },
		index: { type: Boolean, default: false },
		default: { type: Schema.Types.Mixed },
		options: [{ _id: false, value: String, label: String }],
		/** For reference kinds: the Mongoose model name linked to. */
		ref: { type: String, trim: true },
		min: { type: Number },
		max: { type: Number },
		showInTable: { type: Boolean, default: true },
		searchable: { type: Boolean },
		helper: { type: String, trim: true },
		/** For the formula kind: the calculation, e.g. `total - paid`. */
		formula: { type: String, trim: true },
		/** For the dateformula kind: 'once' — worked out while empty, then kept (docs/date-formulas). */
		calc: { type: String, enum: ['once'] },
		/** For section kinds: the section's own fields, shaped like these (no links or nested sections). */
		fields: { type: [Schema.Types.Mixed], default: undefined },
		/** For a section list: its add button's text. */
		addLabel: { type: String, trim: true },
		/** For the uid kind: the field its slug is made from (docs/cms D2). */
		from: { type: String, trim: true },
		/** For the keyvalue kind: the field of the record picked in `from` that lists its groups (docs/key-values). */
		via: { type: String, trim: true },
		/** For the keyvalue kind: groups (Key values records) always shown, and groups shown when `from` holds a value. */
		groups: { type: [String], default: undefined },
		rules: { type: [{ _id: false, value: { type: String, trim: true }, groups: { type: [String], default: undefined } }], default: undefined },
		/** For the component kind: its component's uid, and whether it's a list of them (docs/cms D3). */
		component: { type: String, trim: true, lowercase: true },
		repeatable: { type: Boolean },
		/** For the blocks kind: the components its items can be (docs/cms D4). */
		components: { type: [String], default: undefined },
		/** For image kinds: the API sends each picture with its library details, not just its address (docs/cms D12). */
		details: { type: Boolean },
		/** For reference kinds: the picker offers only records matching these (a variant's product: With variations). */
		optionFilters: { type: [Schema.Types.Mixed], default: undefined },
		/** For reference kinds: fields shown under each name in the picker (SKU, barcode). */
		pickerDetails: { type: [String], default: undefined },
		/** Autofill, on any field that can hold what it copies: filled from another picked link — a product's tax from its category; `readonly`, `when`, `match` (docs/autofill AF-09). */
		fillFrom: {
			type: new Schema({ from: String, formula: String, readonly: Boolean, when: { type: [Schema.Types.Mixed], default: undefined }, match: { type: String, enum: ['all', 'any'] } }, { _id: false, minimize: false }),
			default: undefined,
		},
	},
	{ _id: false, minimize: false }
);

const schema = new Schema<any>(
	{
		/** The registered Mongoose model name, e.g. 'Invoice' or 'Invoice2'. */
		name: { type: String, required: true, trim: true },
		/** What was asked for, when `name` had to differ because it was taken. */
		requestedName: { type: String, trim: true },
		/** The admin route (and API path), e.g. 'invoices'. */
		route: { type: String, required: true, trim: true, lowercase: true },
		/** Its own collection on the platform; a tenant project's models all share `t_<projectId>` (D21). */
		collectionName: { type: String, required: true, trim: true },
		title: { type: String, required: true, trim: true },
		description: { type: String, trim: true },
		/** Permission key: view-/create-/edit-/delete-<permission>. */
		permission: { type: String, required: true, trim: true, lowercase: true },
		/** The field that names a record wherever it's linked (menus, tables). */
		displayField: { type: String, trim: true },
		/** A collection of records, or a single type holding exactly one (docs/cms D2). */
		kind: { type: String, enum: ['collection', 'single'], default: 'collection' },
		/** Records are drafts until published; the public API and the site read what's published (docs/cms D5). */
		draftAndPublish: { type: Boolean, default: false },
		code: {
			enabled: { type: Boolean, default: false },
			prefix: { type: String, trim: true, uppercase: true },
			padding: { type: Number, default: 4 },
			start: { type: Number, default: 1 },
		},
		/** Per-record access: an owner, a privacy (only me / private / public) and an access list on every record. */
		access: {
			enabled: { type: Boolean, default: false },
			default: { type: String, enum: ['private', 'only-me', 'public'], default: 'private' },
		},
		/**
		 * People can sign up and sign in as a record of this model (docs/widgets
		 * W-25): only models switched on here can be the Login widget's customer
		 * model. Off by default; can't go off while the widget uses it.
		 */
		signIn: {
			enabled: { type: Boolean, default: false },
		},
		/**
		 * The model's public API for a tenant project's own site or app
		 * (docs/multi-tenancy WO-11): /public/api/<project>/<route>. Which actions
		 * answer, whether they need a signed-in customer of the project, and
		 * whether each customer only reaches their own records.
		 */
		publicApi: {
			enabled: { type: Boolean, default: false },
			actions: { type: [String], enum: ['list', 'get', 'create', 'update', 'delete'], default: undefined },
			/** 'key': its endpoints need a server key (docs/api-builder) — derived from them, never set here. */
			auth: { type: String, enum: ['none', 'customer', 'key'], default: 'none' },
			ownerOnly: { type: Boolean, default: false },
			/** What the site or app uses it for — shown in the API reference (a template's endpoint note, T-09). */
			note: { type: String, trim: true, maxlength: 300, default: '' },
			/**
			 * Fields the public API never writes — the business sets them (an
			 * order's status, a payment reference). On create they take their
			 * default; on update what's sent for them is ignored.
			 */
			readOnlyFields: { type: [String], default: undefined },
		},
		fields: { type: [fieldSchema], default: [] },
		active: { type: Boolean, default: true },
		/** Bumped on every change; a process rebuilds its copy when it differs. */
		version: { type: Number, default: 1 },
		sidebarItem: { type: Schema.Types.ObjectId, ref: 'SidebarItem' },
		/**
		 * Pre-built by a part of MINT that relies on it (docs/ecommerce EC4): 'commerce' for a store's
		 * models. Its `systemFields` can't be deleted, renamed or retyped, and the model can't be
		 * deleted; anything else (labels, help, new fields, layout) changes as usual.
		 */
		system: { type: String, trim: true, default: undefined },
		systemFields: { type: [String], default: undefined },
		createdBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
		updatedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
	},
	{ timestamps: true, versionKey: false, minimize: false }
);

// Tenant documents carry organization/project; every query is confined to its scope (docs/multi-tenancy).
schema.plugin(tenantScoped);
schema.plugin(forgetsScopeReads);
// Names and routes are unique per scope (the super admin's, or one project's);
// a tenant model is compiled under an internal name (D6). Collections are global.
schema.index({ organization: 1, project: 1, name: 1 }, { unique: true });
schema.index({ organization: 1, project: 1, route: 1 }, { unique: true });
// Two super-admin models never share a collection; a project's all do (D21, WO-43).
schema.index({ collectionName: 1 }, { unique: true, partialFilterExpression: { organization: null }, name: PLATFORM_COLLECTION_INDEX });

export default mongoose.model<any>('ModelDefinition', schema, 'modeldefinitions');
