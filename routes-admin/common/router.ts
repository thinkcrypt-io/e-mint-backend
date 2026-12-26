// Import necessary modules from their respective files
import { getKeyValueGroups } from '../../library/functions/keyValue.function.js';
import express from 'express';
// import { Product as Model, productSettings as settings } from '../../models/index.js';
import {
	updateDocument,
	getAllDocuments,
	getDocumentById,
	getDocumentToEditById,
	duplicateDocument,
	exportCsv,
	updateManyDocuments,
	exportPdf,
	getCount,
	getFilters,
	getSum,
	getSchema,
	deleteDocument,
	getDocumentByCode,
	getDocumentBySlug,
	getDistinctFields,
	getPageRoute,
} from '../../controllers/index.js';

import { getConfig } from '../../library/controllers/index.js';

import {
	adminProtect,
	validate,
	paginate,
	filter,
	adminPermissions,
	ifExists,
} from '../../middleware/index.js';
import { constructPermissions, constructConfig, SettingsType } from '../../imports.js';
import mongoose from 'mongoose';
import createDocument from '../../admin-controllers/common/createDocument.controller.js';
import { booksOneAtATime } from '../../library/functions/accounting/engine.js';
import { bulkPublish, publishAction, scheduleAction } from '../../library/controllers/crud/publish.controller.js';
import getViewDocument, { getViewTab } from '../../library/controllers/builder/viewDocument.controller.js';
import { rollupResponses, rollupsOf } from '../../library/functions/rollups.function.js';
import getStats from '../../library/controllers/aggregate/getStats.controller.js';
import getTotals from '../../library/controllers/aggregate/getTotals.controller.js';
import getStack from '../../library/controllers/crud/getStack.controller.js';
import getReport from '../../library/controllers/aggregate/getReport.controller.js';
import {
	bulkArchive,
	bulkDelete,
	bulkDuplicate,
	bulkRestore,
	bulkLink,
	bulkStatus,
	mergePreview,
	mergeRecords,
} from '../../library/controllers/bulk/bulkActions.controller.js';
import exportRows from '../../library/controllers/export/exportRows.controller.js';
import { importRows, importTemplate } from '../../library/controllers/bulk/importRows.controller.js';
import exportRecordsPdf from '../../library/controllers/export/exportRecordsPdf.controller.js';
import { exportRichText } from '../../library/controllers/export/exportDocx.controller.js';
import exportTemplate from '../../library/controllers/pdfTemplates/exportTemplate.controller.js';
import { formulasOf, stripFormulaKeys } from '../../library/functions/formula.function.js';
import { autofill } from '../../library/functions/linkedFill.function.js';
import { hiddenFields, rulesOf } from '../../library/functions/formRules.function.js';
import { previewLinked } from '../../library/functions/linkedRelationships.function.js';
import { CANDIDATES, literalPattern, rankHits, runChain, searchOptionsOf, subRequest, toHits } from '../../library/functions/navSearch.function.js';
import {
	resolveRoute,
	resourceRouteKey,
	ResolvedRoute,
} from '../../library/functions/resolveRoute.function.js';

// Define the permissions
// const permission = 'product';

type ControllerOptions = {
	post?: any;
	getAll?: any;
	update?: any;
	updateMany?: any;
	getById?: any;
	getByCode?: any;
	getBySlug?: any;
	delete?: any;
	copy?: any;
	count?: any;
	sum?: any;
	export?: any;
	filter?: any;
	schema?: any;
	config?: any;
	distinct?: any;
};

// Enhanced types for dynamic routes
type CustomRoute = {
	path: string;
	method: 'get' | 'post' | 'put' | 'delete' | 'patch';
	controller: any;
	middlewares?: any[];
	description?: string;
};

// Initialize a new router
type RouteOptions = {
	Model: mongoose.Model<any>;
	settings: SettingsType<any>;
	permission: string;
	injectMiddleware?: ControllerOptions;
	replaceController?: ControllerOptions;
	frontendConfig?: any;
	customRoutes?: CustomRoute[];
	route?: string; // Optional route name for frontend configuration
	/**
	 * Who may call the route: adminProtect and the admin role's permissions by
	 * default. A tenant project's built models pass their own (the request is
	 * already signed in and scoped; permissions are the organization role's —
	 * docs/multi-tenancy WO-08).
	 */
	auth?: { protect: any; hasPermission: (permissions: string[]) => any };
};

const defineRoutes = ({
	Model,
	settings,
	permission,
	injectMiddleware,
	replaceController,
	frontendConfig,
	route,
	customRoutes = [], // Default to empty array
	auth,
}: RouteOptions) => {
	const router = express.Router();
	const protect = auth?.protect || adminProtect;
	const hasPermission = auth?.hasPermission || adminPermissions;
	// Construct configuration and permissions
	const config = constructConfig({
		model: Model,
		config: settings,
		options: { role: 'admin' },
	});

	const permissions = constructPermissions(permission);

	// Read by collectResourceRoutes: the code a route was built from, which the
	// builder seeds into RouteSettings / RouteConfig and falls back to.
	(router as any).routeSource = { Model, settings, frontendConfig, permission, route };

	// Every request first resolves what this route runs on — the published
	// RouteSettings / RouteConfig for it, or the code above when there is none
	// — so a publish in the builder changes validation, editable fields,
	// populate, the table's config and the rest without a redeploy.
	router.use(async (req: any, res: any, next: any) => {
		try {
			req.resolvedRoute = await resolveRoute(resourceRouteKey(req), {
				Model,
				settings,
				frontendConfig,
				built: config,
			});
			// Which copy served this request — for debugging only; the body has
			// the same shape either way.
			const { sources } = req.resolvedRoute;
			res.setHeader('X-Route-Source', `settings=${sources.settings}; config=${sources.config}`);
			next();
		} catch (e) {
			next(e);
		}
	});

	// Fields worked out from linked records (settings `rollup`): filled in on
	// every read — the list, one record, its page (rollups.function.ts).
	router.use(rollupResponses);

	// A middleware or controller built from the resolved route at request time
	// instead of from the code config at boot. The factories are closures over
	// their options, so building one per request costs nothing worth caching.
	const R =
		(make: (built: any, resolved: ResolvedRoute) => any) => (req: any, res: any, next: any) =>
			make(req.resolvedRoute.built, req.resolvedRoute)(req, res, next);

	// Formula fields are calculated, never sent: drop them from what came in
	// (before validation, which would refuse a read-only field) and hand the
	// route's formulas to the controller that saves.
	const formulas = (req: any, _res: any, next: any) => {
		req.formulas = formulasOf(req.resolvedRoute?.settings);
		// Rollups are worked out on read, never stored: whatever a form sends back for one goes.
		for (const r of rollupsOf(req.resolvedRoute?.settings)) {
			if (req.body && typeof req.body === 'object') delete req.body[r.key];
			if (req.body?.updates && typeof req.body.updates === 'object') delete req.body.updates[r.key];
		}
		if (req.formulas.length) {
			stripFormulaKeys(req.body, req.formulas);
			stripFormulaKeys(req.body?.updates, req.formulas);
		}
		next();
	};

	// A Yes/No sent blank ('' or null) is a No: false is a real answer, so a
	// required Yes/No left unticked saves as false instead of being refused.
	const yesNoBlanks = (req: any, _res: any, next: any) => {
		const settings = req.resolvedRoute?.settings || {};
		for (const body of [req.body, req.body?.updates])
			if (body && typeof body === 'object')
				for (const key of Object.keys(body))
					if (settings[key]?.type === 'boolean' && (body[key] === '' || body[key] === null)) body[key] = false;
		next();
	};

	// Conditional form fields (formRules.function.ts): a field hidden by its
	// rule for the values being saved is dropped from the body — and, on create,
	// isn't required. An update reads the rules against the record as it will be.
	const formRules = async (req: any, _res: any, next: any) => {
		try {
			const rules = rulesOf(req.resolvedRoute?.settings, req.resolvedRoute?.frontendConfig);
			req.formHidden = [];
			if (Object.keys(rules).length && req.body && typeof req.body === 'object') {
				const current = req.params?.id && mongoose.isValidObjectId(req.params.id) ? await Model.findById(req.params.id).lean() : null;
				req.formHidden = hiddenFields(rules, { ...(current || {}), ...req.body });
				for (const key of req.formHidden) delete req.body[key];
			}
			next();
		} catch (e) {
			next(e);
		}
	};
	// Autofill fields (settings schema.fillFrom, docs/autofill): filled from the
	// picked record before validation checks them. Editable ones when left empty
	// (on update: when their link changes in this save); read-only ones are
	// never taken from the body — `req.autofilled` carries what the controller sets.
	const linkedFills = async (req: any, _res: any, next: any) => {
		try {
			const id = req.params?.id;
			const current = id && mongoose.isValidObjectId(id) ? await Model.findById(id).lean() : null;
			req.autofilled = await autofill(req, req.resolvedRoute?.settings, req.body, current);
			next();
		} catch (e) {
			next(e);
		}
	};
	/** A validator with the hidden fields made optional. */
	const relaxed = (schema: any, hidden: string[] = []) =>
		hidden.reduce((s, key) => {
			try {
				return s.fork([key], (f: any) => f.optional());
			} catch {
				return s; // not in this validator
			}
		}, schema);

	//Define the middlewares
	const middlewares = {
		//Middleware for creating a new category
		post: [
			protect,
			formulas,
			yesNoBlanks,
			formRules,
			linkedFills,
			R(c => (req: any, res: any, next: any) => validate(relaxed(c.VALIDATORS.POST, req.formHidden))(req, res, next)),
			R(c => ifExists(c.EXIST_OPTIONS)),
			hasPermission([permissions.create]),
			...(injectMiddleware?.post || []),
		],
		//Middleware for getting all categories
		getAll: [
			protect,
			paginate,
			R(c => filter(c.FILTER_OPTIONS)),
			hasPermission([permissions.read]),
			...(injectMiddleware?.getAll || []),
		],
		//Middleware for updating a category
		update: [
			protect,
			formulas,
			yesNoBlanks,
			formRules,
			linkedFills,
			R(c => validate(c.VALIDATORS.UPDATE)),
			hasPermission([permissions.update]),
			...(injectMiddleware?.update || []),
		],
		//Middleware for updating many categories
		updateMany: [
			protect,
			formulas,
			yesNoBlanks,
			hasPermission([permissions.update]),
			...(injectMiddleware?.updateMany || []),
		],
		//Middleware for getting a category by ID
		getById: [protect, hasPermission([permissions.read]), ...(injectMiddleware?.getById || [])],
		//Middleware for getting a category by ID
		getByCode: [protect, hasPermission([permissions.read]), ...(injectMiddleware?.getByCode || [])],
		//Middleware for getting a category to edit by ID
		getBySlug: [protect, hasPermission([permissions.read]), ...(injectMiddleware?.getBySlug || [])],
		//Middleware for deleting a category
		delete: [protect, hasPermission([permissions.delete]), ...(injectMiddleware?.delete || [])],
		//Middleware for copying a category
		copy: [protect, hasPermission([permissions.create]), ...(injectMiddleware?.copy || [])],
		// Middleware for getting the count of categories
		count: [protect, ...(injectMiddleware?.count || [])],
		// Middleware for exporting category data. Read permission: exporting a
		// route is reading it (this used to let any signed-in admin export anything).
		export: [
			protect,
			R(c => filter(c.FILTER_OPTIONS)),
			hasPermission([permissions.read]),
			...(injectMiddleware?.export || []),
		],
		// Middleware for filtering documents
		filter: [protect, ...(injectMiddleware?.filter || [])],
		distinct: [protect, R(c => filter(c.FILTER_OPTIONS)), ...(injectMiddleware?.distinct || [])],
		// Dashboard numbers: what the list would return (filters, read permission,
		// access), with no search box — its empty match would leave out records
		// that have none of the searchable fields.
		stats: [
			protect,
			R(c => filter({ ...c.FILTER_OPTIONS, allowSearch: [] })),
			hasPermission([permissions.read]),
			...(injectMiddleware?.getAll || []),
		],
		// The record's neighbours in the list: what opening it checks, kept as
		// `recordQuery`, then what listing it checks, from a clean query.
		stack: [
			protect,
			hasPermission([permissions.read]),
			(req: any, _res: any, next: any) => {
				req.listQuery = { ...(req.queryHelper || {}) };
				next();
			},
			...(injectMiddleware?.getById || []),
			(req: any, _res: any, next: any) => {
				req.recordQuery = req.queryHelper;
				req.queryHelper = req.listQuery;
				next();
			},
			paginate,
			R(c => filter(c.FILTER_OPTIONS)),
			...(injectMiddleware?.getAll || []),
		],
	};

	//GENERIC_ROUTES
	// Define the routes
	router
		.route('/')
		.get(...middlewares.getAll, replaceController?.getAll || R(c => getAllDocuments(c.QUERY_OPTIONS)))
		.post(...middlewares.post, replaceController?.post || createDocument(config.MODEL));

	//:id is a dynamic parameter that will be extracted from the URL
	router
		.route('/:id')
		.get(
			...middlewares.getById,
			replaceController?.getById || R(c => getDocumentById(c.QUERY_OPTIONS))
		)
		.put(...middlewares.update, replaceController?.update || R(c => updateDocument(c.EDITS)))
		.delete(...middlewares.delete, replaceController?.delete || deleteDocument(config.MODEL));

	//:code is a dynamic parameter that will be extracted from the URL
	router
		.route('/g/code/:code')
		.get(
			...middlewares.getByCode,
			replaceController?.getByCode || R(c => getDocumentByCode(c.QUERY_OPTIONS))
		);

	//:id is a dynamic parameter that will be extracted from the URL
	router
		.route('/g/id/:id')
		.get(
			...middlewares.getById,
			replaceController?.getById || R(c => getDocumentById(c.QUERY_OPTIONS))
		);

	//:id is a dynamic parameter that will be extracted from the URL
	router
		.route('/g/slug/:slug')
		.get(
			...middlewares.getBySlug,
			replaceController?.getBySlug || R(c => getDocumentBySlug(c.QUERY_OPTIONS))
		);

	// One record laid out by the route's `view` config, with the records it
	// references and the ones that reference it. 404 without a view config.
	// One page of a view tab: records of another route that reference this one.
	router.get(
		'/get/view/:id/tab/:index',
		...middlewares.getById,
		R((c, r) => getViewTab({ resolved: r, Model }))
	);
	router.get(
		'/get/view/:id',
		...middlewares.getById,
		R((c, r) => getViewDocument({ resolved: r, Model }))
	);

	// A key-value field's sections for a pick (a product's specifications from its category) — docs/key-values.
	if (route) router.get('/get/keyvalue/:field', protect, hasPermission([permissions.read]), getKeyValueGroups(route));

	//Find to edit
	router.get(
		'/edit/:id',
		...middlewares.getById,
		replaceController?.getById || getDocumentToEditById(config.MODEL)
	);

	//Update Many
	router.put(
		'/update/many',
		...middlewares.updateMany,
		replaceController?.updateMany || R(c => updateManyDocuments(c.EDITS))
	);

	//get Filters & count & schema
	router.get(
		'/get/filters',
		...middlewares.filter,
		replaceController?.filter || getFilters(config.FILTER_LIST)
	);
	router.get(
		'/get/count',
		...middlewares.count,
		replaceController?.count || getCount(config.MODEL)
	);
	router.get(
		'/get/schema',
		replaceController?.schema || R((c, r) =>
				getSchema({
					...c.SCHEMA,
					formRules: r.frontendConfig?.formRules,
					form: r.frontendConfig?.form,
					linkedRelationships: r.frontendConfig?.linkedRelationships,
					route: r.key,
				})
			)
	);
	// Registered for every route, not only those with a config file: a
	// RouteConfig published in the builder makes any route a generic page.
	// With neither, these answer exactly as an unregistered path did.
	const noConfig = (req: any, res: any) =>
		res
			.status(404)
			.json({ error: 'Not Found', message: 'The requested resource could not be found' });

	router.get(
		'/get/config',
		replaceController?.config ||
			R((c, r) =>
				r.frontendConfig ? getConfig({ config: r.frontendConfig, schema: c.SCHEMA, route }) : noConfig
			)
	);

	router.get(
		'/get/route',
		replaceController?.config ||
			R((c, r) =>
				// A route with no config file whose published config has no page
				// header (only a view, say) hasn't gained a table page: it answers
				// as it did before it had any config.
				!r.frontendConfig || (!frontendConfig && !r.frontendConfig.route && !route)
					? noConfig
					: getPageRoute({ config: r.frontendConfig, route })
			)
	);

	//Export as CSV and PDF
	router.post(
		'/export/csv',
		...middlewares.export,
		replaceController?.export || R(c => exportCsv(c.EXPORT_OPTIONS))
	);
	router.post(
		'/export/pdf',
		...middlewares.export,
		replaceController?.export || R(c => exportPdf(c.EXPORT_OPTIONS))
	);

	//Duplicate
	router.put(
		'/copy/:id',
		...middlewares.copy,
		replaceController?.copy || duplicateDocument({ model: config.MODEL })
	);

	//Count/Sum Aggregations

	router.get(
		'/get/sum/:field',
		...middlewares.count,
		replaceController?.sum || getSum(config.MODEL)
	);

	// A dashboard widget's number, series or breakdown (getStats.controller.ts).
	router.get('/get/stats', ...middlewares.stats, getStats(config.MODEL));

	// The previous and next record in the table, under its filters and sort (getStack.controller.ts).
	// A list with a controller of its own keeps its order in code this can't read: no neighbours.
	router.get(
		'/get/stack/:id',
		...middlewares.stack,
		replaceController?.getAll ? (_req: any, res: any) => res.status(200).json({ prev: null, next: null }) : getStack(config.MODEL)
	);

	// Totals of the rows ticked in the table — "View total" (getTotals.controller.ts).
	router.post('/get/totals', ...middlewares.stats, getTotals(config.MODEL));

	// A saved report's rows, breakdown or timeline, on screen or as a file (docs/panel-users RP-02).
	router.post('/get/report', ...middlewares.export, getReport(config.MODEL));

	// Bulk actions on the ticked rows (bulkActions.controller.ts): the route's
	// permission for the action, and the list's access rules in queryHelper.
	// On access-restricted routes deleting and merging are the owner's alone.
	// An accounting project's posting documents change one at a time, so each takes its entries in and out of the books (docs/accounting AC-03).
	const bulk = (perm: string) => [protect, hasPermission([perm]), ...(injectMiddleware?.getAll || []), booksOneAtATime(config.MODEL)];
	const bulkOpts = { Model: config.MODEL, ownerOnly: !!injectMiddleware?.delete };
	router.post('/bulk/delete', ...bulk(permissions.delete), bulkDelete(bulkOpts));
	router.post('/bulk/restore', ...bulk(permissions.delete), bulkRestore(bulkOpts));
	router.post('/bulk/duplicate', ...bulk(permissions.create), bulkDuplicate(bulkOpts));
	router.post('/bulk/archive', ...bulk(permissions.update), bulkArchive(bulkOpts));
	router.post('/bulk/status', ...bulk(permissions.update), bulkStatus(bulkOpts));
	router.post('/bulk/link', ...bulk(permissions.update), bulkLink(bulkOpts));
	router.post('/bulk/merge/preview', ...bulk(permissions.delete), mergePreview(bulkOpts));
	router.post('/bulk/merge', ...bulk(permissions.delete), mergeRecords(bulkOpts));

	// Drafts and publishing (docs/cms D5): the draft put live, taken off, or thrown away. /bulk first, so it's never an id.
	router.post('/bulk/publish', ...bulk(auth ? `publish-${permission}` : permissions.update), bulkPublish(config.MODEL, route));
	// Publish is a right of its own in a tenant project (D11): publish-<route>; the super admin keeps edit.
	const publishKey = auth ? `publish-${permission}` : permissions.update;
	const publishing = [protect, hasPermission([publishKey]), ...(injectMiddleware?.update || [])];
	router.post('/:id/publish', ...publishing, publishAction(config.MODEL, route, 'publish'));
	router.post('/:id/unpublish', ...publishing, publishAction(config.MODEL, route, 'unpublish'));
	router.post('/:id/discard', ...publishing, publishAction(config.MODEL, route, 'discard'));
	// Scheduling (docs/cms D7, CMS-11): publish at / take off at — the Publish right too.
	router.post('/:id/schedule', ...publishing, scheduleAction(config.MODEL, route));

	// Linked Relationships: what saving the form's values would change in the
	// records they pick — the form's hint. Nothing is written.
	router.post('/linked/preview', protect, hasPermission([permissions.read]), previewLinked(config.MODEL));

	// Bulk upload from a CSV, Excel or JSON file (importRows.controller.ts):
	// the create permission; checked row by row like the create form, saved
	// only when every row passes.
	router.get('/bulk/import/template', protect, hasPermission([permissions.create]), importTemplate(config.MODEL));
	router.post('/bulk/import', protect, hasPermission([permissions.create]), booksOneAtATime(config.MODEL), importRows(config.MODEL));

	// The table as a CSV / Excel / PDF file, and records as PDF pages — what
	// the list's filters and access let the admin see.
	router.post('/export/rows', ...middlewares.export, exportRows(config.MODEL));
	router.post('/export/records', ...middlewares.export, exportRecordsPdf(config.MODEL));
	// Records printed with a PDF template (docs/pdf-templates) — reading them, like the rest.
	router.post('/export/template', ...middlewares.export, exportTemplate(config.MODEL));
	// One record's rich-text field as a file — Word, PDF, Markdown or text (row menu → Download;
	// the record page; the full-page editor's Export). /export/docx is the Word file alone.
	router.post('/export/richtext', ...middlewares.export, exportRichText(config.MODEL));
	router.post('/export/docx', ...middlewares.export, exportRichText(config.MODEL, 'docx'));

	//Get distinct values for a field
	router.get(
		'/get/distinct/:key',
		...middlewares.distinct,
		replaceController?.distinct || getDistinctFields({ model: config.MODEL })
	);

	// The navbar search (navSearch.function.ts, WO-54): this page's records
	// matching `q`, read through its own list middlewares — permission, filters,
	// per-record access — so it never shows what the list wouldn't. Null when
	// the page has search off, or the person can't list it.
	(router as any).searchRecords = async (
		req: any,
		{ key, q, limit, display, title }: { key: string; q: string; limit: number; display: string; title?: string }
	) => {
		if (replaceController?.getAll) return null;
		const resolved = await resolveRoute(key, { Model, settings, frontendConfig, built: config });
		const options = searchOptionsOf(resolved.frontendConfig);
		if (!options) return null;
		const searchable: string[] = resolved.built.FILTER_OPTIONS?.allowSearch || [];
		const picked = (options.fields || []).filter(f => searchable.includes(f));
		const fields = picked.length ? picked : searchable;
		if (!fields.length) return null;

		const sub = subRequest(req, { search: literalPattern(q) });
		sub.resolvedRoute = resolved;
		const chain = [
			filter({ ...resolved.built.FILTER_OPTIONS, allowSearch: fields }),
			hasPermission([permissions.read]),
			...(injectMiddleware?.getAll || []),
		];
		if (!(await runChain(chain, sub))) return null;

		const s: any = resolved.settings || {};
		const select = Object.fromEntries([...new Set([display, 'code', ...fields])].filter(f => f && f !== '_id').map(f => [f, 1]));
		const docs = await Model.find(sub.queryHelper || {}, select)
			.sort({ updatedAt: -1 })
			.limit(CANDIDATES)
			.maxTimeMS(3000)
			.lean();
		const labels = Object.fromEntries(fields.map(f => [f, s[f]?.label || s[f]?.schema?.label || s[f]?.title || f]));
		return {
			route: key,
			title: resolved.frontendConfig?.route?.title || title || key,
			hits: rankHits(toHits(docs, { display, fields, labels, q }), q).slice(0, limit),
			more: docs.length > limit,
		};
	};

	customRoutes.forEach((customRoute: CustomRoute) => {
		const {
			path,
			method,
			controller,
			middlewares: customMiddlewares = [],
			description,
		} = customRoute;

		const fullPath = path;

		// Log route registration for debugging
		console.log(
			`📍 Registering custom route: ${method.toUpperCase()} ${fullPath}${description ? ` - ${description}` : ''}`
		);

		// Determine middlewares to apply
		let routeMiddlewares = [];

		// if (!skipDefaultMiddlewares) {
		// 	// Apply basic protection if not skipped
		// 	routeMiddlewares.push(protect);
		// }

		// Add custom middlewares
		routeMiddlewares.push(...customMiddlewares);

		// Register the route based on HTTP method
		switch (method) {
			case 'get':
				router.get(fullPath, ...routeMiddlewares, controller);
				break;
			case 'post':
				router.post(fullPath, ...routeMiddlewares, controller);
				break;
			case 'put':
				router.put(fullPath, ...routeMiddlewares, controller);
				break;
			case 'delete':
				router.delete(fullPath, ...routeMiddlewares, controller);
				break;
			case 'patch':
				router.patch(fullPath, ...routeMiddlewares, controller);
				break;
			default:
				console.warn(`⚠️ Unsupported HTTP method: ${method} for route: ${fullPath}`);
		}
	});

	return router;
};

// Export the router
export default defineRoutes;
