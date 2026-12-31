import express from 'express';
import { lockedChanges } from '../library/functions/fieldLocks.function.js';
import Joi from 'joi';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import TenantProject from '../library/models/tenancy/tenantProject.model.js';
import { bySlug } from '../library/functions/spaces.function.js';
import Organization from '../library/models/tenancy/organization.model.js';
import ProjectCustomer, { CUSTOMER_TOKEN_KIND } from '../library/models/tenancy/projectCustomer.model.js';
import ModelDefinition from '../library/models/builder/modelDefinition.model.js';
import { currentScope, runInScope } from '../library/functions/tenantScope.function.js';
import {
	compiledModel,
	displayFieldOf,
	generateSettings,
	makeTargetLookup,
	syncDynamicModels,
} from '../library/functions/dynamicModels.function.js';
import { getActiveSettings } from '../library/functions/resolveRoute.function.js';
import { dataToSettings } from '../library/functions/routeRegistry.function.js';
import { applyFormulasLinked, formulasOf, stripFormulaKeys } from '../library/functions/formula.function.js';
import { fillDoc } from '../library/functions/linkedFill.function.js';
import { recalculateDependents } from '../library/functions/formulaDependents.function.js';
import { rateLimit } from '../library/functions/rateLimit.function.js';
import { signUp } from '../library/functions/marketing/signup.js';
import { apiGetContact, apiGroups, apiPutContact, apiStopContact } from '../library/functions/marketing/api.js';
import { busyGate } from '../library/functions/busyGate.function.js';
import { sharedRead } from '../library/functions/scopeReads.function.js';
import { TenancyError, handle } from '../library/functions/tenancy.function.js';
import { loadSite, publicConfig, publicSettings, robotsTxt, siteOrigin, siteTags } from '../library/functions/siteConfig.function.js';
import { sitemapEntries, sitemapResponse } from '../library/functions/sitemap.function.js';
import { contactOf, forwardConversion, forwardPageviews, visitorOf } from '../library/functions/serverTracking.function.js';
import { recordBatch, recordCrawl } from '../library/functions/visitorAnalytics.function.js';
import { later, notifyTenant, projectAudience, projectHrefFor } from '../library/functions/tenantNotify.function.js';
import { fireWebhooks } from '../library/functions/webhooks.function.js';
import { fireAutomations } from '../library/functions/automations.function.js';
import { LinkedError, linkedForApi, linkedRulesOf } from '../library/functions/linkedRelationships.function.js';
import { resolveOther, resources } from '../library/controllers/builder/viewDocument.controller.js';
import { loadWidgets, publicWidgets } from '../library/functions/widgets.function.js';
import { accountByEmail, accountsModel, checkCustomerRole, currentAccount, customerRole, linkCustomerRecord, registerInModel, signInLocked, syncCustomerRecord } from '../library/functions/authMapping.function.js';
import { welcomeCustomer } from '../library/functions/mail.function.js';
import { canEmailCustomers, resetPassword, sendResetLink } from '../library/functions/customerReset.function.js';
import { checkout, checkoutOptions, customerOrders, paymentStatus } from '../library/functions/payments.function.js';
import { cleanLines, customerCart, getProduct, loadShop, priceCart, setCustomerCart } from '../library/functions/shop.function.js';
import ApiCall from '../library/models/tenancy/apiCall.model.js';
import { callRecord } from '../library/functions/apiLogs.function.js';
import { isDraftModel, liveCount, liveFind, liveFindOne } from '../library/functions/drafts.function.js';
import { Access, askedPopulate, defaultPopulate, defsByName, populateDocs } from '../library/functions/contentPopulate.function.js';
import { withImageDetails } from '../library/functions/mediaDetails.function.js';
import ApiEndpoint from '../library/models/tenancy/apiEndpoint.model.js';
import {
	checkCreate,
	ensureEndpoints,
	matchEndpoint,
	outOf,
	reachOf,
	sendsServerKey,
	serverKeyOf,
	writableOf,
} from '../library/functions/apiEndpoints.function.js';
import { isRenderer, NotFound, renderPage } from '../library/siteBuilder/render.js';
import { headHtml, siteHead } from '../library/functions/siteHead.function.js';
import { siteEdge } from '../library/functions/siteEdge.function.js';
import { noteEdgePing } from '../library/functions/seoWatch.function.js';
import { ensureProjectKey, projectByKey } from '../library/functions/projectKey.function.js';
import { apiOrigin } from '../library/controllers/mcp/website.tools.js';
import { commerceView } from '../library/functions/commerce/settings.js';
import { storeOf } from '../library/functions/commerce/store.js';
import { addToWishlist, mergeWishlist, myWishlist, removeFromWishlist, viewProduct } from '../library/functions/commerce/wishlist.js';
import { storeSearch, storeSuggest } from '../library/functions/commerce/search/engine.js';
import { logSearch, popularQueries, recordEvents } from '../library/functions/commerce/search/events.js';
import { listSearchUsesEngine, publicAnswer, searchIsOn, searchRequestOf } from '../library/functions/commerce/search/http.js';
import { createWebsite, myWebsiteOrder, myWebsiteOrders, publicOrder, trackWebsite } from '../library/functions/commerce/orders.js';
import { chatModels } from '../library/functions/chatbot/kit.js';
import { botGreeting, botName } from '../library/functions/chatbot/persona.js';
import { VoiceError, hear as voiceHear, publicVoice, ready as voiceReady, settingsWithKeys, speak as voiceSpeak } from '../library/functions/chatbot/voice/index.js';
import { addUsage, overLimit, spokenSeconds } from '../library/functions/chatbot/voice/usage.js';
import { reply as chatbotReply, settingsOf as chatbotSettingsOf, staffMessage as chatbotStaff } from '../library/functions/chatbot/reply.js';
import {
	fieldKeys,
	isId,
	listCapabilities,
	listFilters,
	listSelect,
	listSort,
	outKeys,
	projectDefs,
	publicDefs,
	publicReach,
	refPopulates,
	shape,
} from '../library/functions/publicRecords.function.js';

/**
 * Tells the project's people who can see `route` that something came in from
 * the site (WO-37) — after the response, never failing it.
 */
const tellTeam = (req: any, { route, permission, title, message, path, record }: { route: string; permission: string; title: string; message?: string; path: string; record?: any }) =>
	later(async () => {
		const project = req.project;
		const people = await projectAudience({ organization: project.organization, project: project._id, permission });
		const href = await projectHrefFor(project, path);
		await notifyTenant(
			people.map(recipient => ({ recipient, organization: project.organization, project: project._id, type: 'site-record', title, message, href, route, record }))
		);
	});

/**
 * /public/api — a tenant project's public API (docs/multi-tenancy WO-11), for
 * the tenant's own website or app. No admin or tenant token: the project is
 * named by its key, `?apiKey=<mint_pk_…>` or `X-Api-Key` (docs/api-builder
 * D14; 401 api_key_missing / api_key_invalid without a good one), and each
 * model answers only what its endpoints allow.
 *
 *   GET  /                      the project's public info (name, type, models)
 *   POST /auth/register         { name, email, password, customerRole? }  → { token, customer }
 *   POST /auth/login            { email, password, customerRole? }        → { token, customer }
 *                               customerRole (W-27): a role login — sign up as that customer role
 *                               (403 customer_role_closed unless people may), sign in only with it
 *                               (403 customer_role_mismatch)
 *   GET  /auth/me               the signed-in customer (`record`: their record in the project’s own customer model, docs/widgets W-24)
 *   PUT  /auth/me               { name, phone }
 *   POST /auth/logout-everywhere  signs every device out
 *   POST /auth/forgot           { email, returnTo? }      → emails a link to choose a new password (W-25)
 *   POST /auth/reset            { token, password }        → { token, customer } — the link's token, signed in
 *   POST /auth/change-password  { currentPassword, password } → { token, customer } — signed in; other devices signed out
 *   GET  /:route                list   ?page&limit(≤100)&sort=-a,b&search=&<field>=<value>&<field>[<op>]=<value>
 *   GET  /:route/:id            get
 *   POST /:route                create
 *   PUT  /:route/:id            update
 *   DELETE /:route/:id          delete
 *
 * An endpoint for signed-in customers may admit only some customer roles
 * (W-26, `access.customerRoles` — not the team's roles): the sign-in model's
 * Customer role field on the customer's record — 403
 * `customer_role_required` otherwise. The public API never writes that field.
 *
 * A model with `auth: 'customer'` needs `Authorization: Bearer <customer
 * token>` of this project; with `ownerOnly` each customer only reaches the
 * records they created (the record's `_customer`, set by the server). Only the
 * model's own fields go in and out (plus _id, code, createdAt, updatedAt) —
 * never `_customer`, never anything else. Fields the builder made read-only
 * (`publicApi.readOnlyFields` — an order's status, a payment reference) and
 * formulas are never written: on create they take their default, on update
 * they're left as they are; `GET /` marks them `readOnly`.
 */

const router = express.Router({ mergeParams: true });

const secret = () => process.env.JWT_PRIVATE_KEY || 'fallback_key_12345_924542';
const authLimit = rateLimit({ name: 'public-auth', windowMs: 15 * 60 * 1000, max: 40 });
const apiLimit = rateLimit({ name: 'public-api', windowMs: 60 * 1000, max: 300, skip: isRenderer });

const check = (schema: Joi.Schema, body: any) => {
	const { error, value } = schema.validate(body || {}, { abortEarly: true, stripUnknown: true });
	if (error) throw new TenancyError(400, error.details[0].message.replace(/"/g, ''));
	return value;
};

/* -------------------------------------------------------- the project */

// The chat through the mint-chat Worker (docs/chatbot CB-11): the Worker's address is what reaches us, so it sends the
// visitor's. Counted per visitor, as when the browser calls Mint itself — no more trusted than X-Forwarded-For.
router.use((req: any, _res: any, next: any) => {
	const ip = String(req.headers['x-mint-visitor-ip'] || '').trim();
	if (ip && req.headers['x-mint-chat'] && String(req.path || '').startsWith('/chatbot') && /^[0-9a-f.:]{3,45}$/i.test(ip))
		Object.defineProperty(req, 'clientIp', { value: ip, configurable: true });
	next();
});
router.use(apiLimit);
// Reads take turns, so a storefront's burst can't fill the memory. Not the chat's, which waits on an AI, nor checkout's.
router.use(busyGate({ max: 16, waitMs: 20_000, skip: req => req.method !== 'GET' || /^\/(chatbot|checkout)(\/|$)/.test(req.path) }));

/** Where a call gets the project key: `?apiKey=` or the `X-Api-Key` header. */
const projectKeyOf = (req: any) => {
	const q = req.query?.apiKey;
	const v = Array.isArray(q) ? q[0] : q;
	return String(v || req.headers['x-api-key'] || '').trim();
};

// The project its key names (docs/api-builder D14) — `?apiKey=` or `X-Api-Key`,
// taken out of the query so it's never read as a filter or logged. Only MINT's
// site renderer (its secret header) still names a project by its slug, as the
// first part of the path. The rest of the request runs in the project's scope.
router.use(async (req: any, res: any, next: any) => {
	try {
		if (req.method === 'OPTIONS') return res.sendStatus(204);
		const key = projectKeyOf(req);
		if (req.query) delete req.query.apiKey;
		let project: any = null;
		if (key) {
			project = await projectByKey(key);
			if (!project) return res.status(401).json({ message: 'That apiKey isn’t valid — it may have been regenerated. Copy the project key from API → Keys.', code: 'api_key_invalid' });
		} else if (isRenderer(req)) {
			const [, first, ...rest] = req.url.split('/');
			const slug = decodeURIComponent(first || '').toLowerCase();
			project = /^[a-z0-9-]{1,120}$/.test(slug) ? await TenantProject.findOne(bySlug(slug)).lean() : null;
			req.url = `/${rest.join('/')}`;
		} else return res.status(401).json({ message: 'The apiKey is missing — add ?apiKey=<your project key>. It’s on API → Keys in your project.', code: 'api_key_missing' });
		if (!project || project.isActive === false) return res.status(404).json({ message: 'Not found' });
		const org: any = await Organization.findById(project.organization, { isActive: 1 }).lean();
		if (!org || org.isActive === false) return res.status(404).json({ message: 'Not found' });
		req.project = project;
		runInScope({ organization: project.organization, project: project._id }, () => next());
	} catch (e) {
		next(e);
	}
});

// The project's request log (docs/api-builder AB-06; T-09's "recent calls"):
// every call but the site's own page renders and analytics beacons — what was
// asked, which endpoint answered, who called, the answer and its time. Never
// bodies, tokens or addresses (apiLogs.function callRecord). The router fills
// `req.apiLog` on the way: the endpoint (open), the customer (customerOf), the
// server key (open), and the error the caller got (here, from res.json).
const UNLOGGED = /^\/(render|track|site)(\/|$)/;
router.use((req: any, res: any, next: any) => {
	if (req.method === 'OPTIONS' || UNLOGGED.test(req.path) || isRenderer(req)) return next();
	const started = Date.now();
	const scope = currentScope();
	req.apiLog = {};
	const json = res.json.bind(res);
	res.json = (body: any) => {
		if (res.statusCode >= 400 && body && typeof body === 'object') req.apiLog.error = { message: body.message, code: body.code };
		return json(body);
	};
	res.on('finish', () => {
		if (!scope) return;
		runInScope(scope, () => ApiCall.create(callRecord(req, res, started))).catch(() => undefined);
	});
	next();
});

/** The signed-in customer of this project, or null. */
const customerOf = async (req: any) => {
	const header = String(req.headers.authorization || '');
	if (!header.startsWith('Bearer ')) return null;
	try {
		const claims: any = jwt.verify(header.slice(7).trim(), secret());
		if (claims?.kind !== CUSTOMER_TOKEN_KIND || claims.project !== String(req.project._id)) return null;
		const row: any = await ProjectCustomer.findById(claims._id).lean();
		if (!row || row.isActive === false || (row.tokenVersion || 0) !== (claims.v || 0)) return null;
		// An account the project's own model holds is as its record is now — gone with it (W-24).
		const now: any = await currentAccount(req.app, req.project, row);
		if (!now) return null;
		// Their customer role on the sign-in model, as the record has it now (W-26). `role` too, for rules' {ref: 'customer.role'}.
		const cr = await customerRole(req.app, req.project, now);
		const customer = { ...now, customerRole: cr, role: cr };
		if (req.apiLog) req.apiLog.customer = customer;
		return customer;
	} catch {
		return null;
	}
};

/** `record`: their record in the project's own customer model (W-24), when Login & account has one. */
const publicCustomer = (c: any) => ({ _id: String(c._id), name: c.name, email: c.email, phone: c.phone || '', record: c.record ? String(c.record) : null, customerRole: c.customerRole ?? null, createdAt: c.createdAt });

/** The account as the site sees it — with its customer role (W-26), read from its record. */
const answerCustomer = async (req: any, c: any) => publicCustomer({ ...c, customerRole: await customerRole(req.app, req.project, c) });

/* ------------------------------------------------------------- models */

router.get(
	'/',
	handle(async req => {
		await ensureEndpoints();
		const [defs, endpoints] = await Promise.all([publicDefs(), ApiEndpoint.find({ enabled: true }).sort({ model: 1, standard: -1, path: 1 }).lean()]);
		await syncDynamicModels({ app: req.app });
		const all: any[] = await ModelDefinition.find({ active: { $ne: false } }, { route: 1, name: 1, title: 1, fields: 1, access: 1, kind: 1, draftAndPublish: 1, publicApi: 1, displayField: 1, code: 1 }).lean();
		const byRoute = new Map<string, any>(all.map((d: any) => [d.route, d]));
		const byName = defsByName(all);
		return {
			name: req.project.name,
			type: req.project.type,
			slug: req.project.publicSlug,
			auth: { register: 'auth/register', login: 'auth/login', me: 'auth/me', forgot: 'auth/forgot', reset: 'auth/reset' },
			models: [...defs.values()].map(d => ({
				route: d.route,
				title: d.title,
				actions: d.publicApi.actions || [],
				auth: d.publicApi.auth || 'none',
				ownerOnly: !!d.publicApi.ownerOnly,
				...(d.publicApi.note && { note: d.publicApi.note }),
				fields: d.fields.map((f: any) => ({
					key: f.key,
					label: f.label || f.key,
					kind: f.kind,
					required: !!f.required,
					...(f.options?.length && { options: f.options.map((o: any) => o.value) }),
					// Never written by the API: sent on create or update, it's ignored.
					...((f.kind === 'formula' || readOnlyOf(d).has(f.key)) && { readOnly: true }),
				})),
				...(d.publicApi.actions || []).includes('list') && listCapabilities(d),
			})),
			// Every endpoint that answers (docs/api-builder): what the reference and the panel's tester read.
			endpoints: endpoints
				.filter((e: any) => byRoute.has(e.model))
				.map((e: any) => {
					const d = byRoute.get(e.model);
					const out = outOf(d, e);
					const writes = new Set(['create', 'update'].includes(e.action) ? writableOf(d, e) : []);
					return {
						name: e.name,
						...(e.note && { note: e.note }),
						method: e.method,
						path: e.path,
						action: e.action,
						model: e.model,
						modelTitle: d.title || d.name,
						standard: !!e.standard,
						who: e.access?.who || 'anyone',
						...(e.access?.who === 'customer' && e.access?.customerRoles?.length && { customerRoles: e.access.customerRoles }),
						rules: (e.access?.when || []).length + (e.action === 'list' ? (e.list?.filters || []).length : 0),
						fields: d.fields
							.filter((f: any) => out.includes(f.key) || writes.has(f.key))
							.map((f: any) => ({
								key: f.key,
								label: f.label || f.key,
								kind: f.kind,
								required: !!f.required,
								...(f.options?.length && { options: f.options.map((o: any) => o.value) }),
								...(f.kind === 'component' && f.repeatable && { repeatable: true }),
								...(out.includes(f.key) && { out: true }),
								...(writes.has(f.key) && { write: true }),
							})),
						...(e.action === 'list' && {
							list: {
								limit: e.list?.limit || 20,
								maxLimit: e.list?.maxLimit || 100,
								...(e.list?.callerFilters !== false ? listCapabilities(d) : { filters: [], search: [], sort: [] }),
							},
						}),
						// The content API (docs/cms CMS-09): links ?populate= fills, and drafts behind a server key.
						...((e.action === 'list' || e.action === 'get') && {
							populate: e.populate ?? defaultPopulate(d, byName),
							...(d.draftAndPublish && { drafts: { param: statusParam(d) } }),
							...(d.kind === 'single' && e.action === 'list' && { single: true }),
						}),
					};
				}),
		};
	})
);

/* --------------------------------------------------------- customers */

const password = Joi.string().min(8).max(200).required().messages({ 'string.min': 'Use at least 8 characters for the password' });

router.post(
	'/auth/register',
	authLimit,
	handle(async req => {
		const body = check(
			Joi.object({
				name: Joi.string().trim().min(1).max(120).required(),
				email: Joi.string().trim().lowercase().email().required(),
				phone: Joi.string().trim().max(40).allow(''),
				password,
				// A role login (W-27): sign up as this customer role — only one people may sign up as.
				customerRole: Joi.string().trim().max(80).allow(''),
			}),
			req.body
		);
		const { customerRole: asRole, ...fields } = body;
		if (asRole) await checkCustomerRole(req.project, asRole, true);
		// The project's own model may hold the accounts (W-24): the record is the account.
		const held = await accountsModel(req.app, req.project);
		let customer: any;
		if (held) {
			const made = await registerInModel(held, fields, { customerRole: asRole || undefined });
			customer = made.customer;
			tellTeam(req, {
				route: made.def.route,
				permission: `view-${made.def.route}`,
				title: `New customer on ${req.project.name}: ${customer.name}`,
				message: customer.email,
				path: `/${made.def.route}/${made.record._id}`,
				record: made.record._id,
			});
		} else {
			if (await ProjectCustomer.exists({ email: body.email }))
				throw new TenancyError(400, 'An account with this email exists — sign in instead.', 'email_taken');
			customer = await ProjectCustomer.create({ ...fields, lastLoginAt: new Date() });
			// A linked copy in the project's own customer model, when Login & account has one (W-24).
			await linkCustomerRecord(req.app, req.project, customer, { customerRole: asRole || undefined });
			tellTeam(req, {
				route: 'customers',
				permission: 'view-customers',
				title: `New customer on ${req.project.name}: ${customer.name}`,
				message: customer.email,
				path: `/customers/${customer._id}`,
				record: customer._id,
			});
		}
		if (req.project.type === 'website') forwardConversion(req.project, req, 'signup', { email: customer.email, phone: customer.phone });
		// A welcome from the business, through its own email server (docs/messaging M-02) — when it has one.
		later(() => welcomeCustomer(req.project, customer, siteOrigin(req.project) || undefined));
		return { token: customer.generateToken(), customer: await answerCustomer(req, customer.toObject()) };
	})
);

router.post(
	'/auth/login',
	authLimit,
	handle(async req => {
		const body = check(
			Joi.object({
				email: Joi.string().trim().lowercase().email().required(),
				password: Joi.string().required(),
				// A role login (W-27): only accounts with this customer role sign in.
				customerRole: Joi.string().trim().max(80).allow(''),
			}),
			req.body
		);
		const role = body.customerRole ? await checkCustomerRole(req.project, body.customerRole, false) : null;
		// The project's own model may hold the accounts (W-24): its record's email signs in. Accounts made
		// before that (MINT's Customers) still sign in with theirs.
		const held = await accountsModel(req.app, req.project);
		const customer: any =
			(held && (await accountByEmail(held, body.email))) || (await ProjectCustomer.findOne({ email: body.email, holder: { $ne: 'model' } }).select('+password'));
		if (!customer || !(await customer.checkPassword(body.password))) throw new TenancyError(400, 'That email and password don’t match.');
		if (customer.isActive === false) throw new TenancyError(400, 'This account has been switched off.');
		// Accounts made before a customer model was chosen get their record now (W-24).
		await linkCustomerRecord(req.app, req.project, customer);
		const now = (await currentAccount(req.app, req.project, customer.toObject())) || customer.toObject();
		const answer = await answerCustomer(req, now);
		if (role && answer.customerRole !== role.value)
			throw new TenancyError(403, `This sign-in is for ${role.label} accounts — yours isn’t one.`, 'customer_role_mismatch');
		customer.lastLoginAt = new Date();
		await customer.save();
		return { token: customer.generateToken(), customer: answer };
	})
);

const signedIn = async (req: any) => {
	const customer = await customerOf(req);
	if (!customer) throw new TenancyError(401, 'Sign in first.', 'customer_required');
	return customer;
};

router.get('/auth/me', handle(async req => publicCustomer(await signedIn(req))));

router.put(
	'/auth/me',
	handle(async req => {
		const customer = await signedIn(req);
		const body = check(Joi.object({ name: Joi.string().trim().min(1).max(120), phone: Joi.string().trim().max(40).allow('') }), req.body);
		const doc = await ProjectCustomer.findByIdAndUpdate(customer._id, { $set: body }, { new: true }).lean();
		await syncCustomerRecord(req.app, req.project, doc, body);
		return answerCustomer(req, (await currentAccount(req.app, req.project, doc)) || doc);
	})
);

/*
 * Forgot password (docs/widgets W-25, customerReset.function.ts). The answer
 * is the same whether the email has an account or not; 409 mail_not_set_up
 * when the business has no email to send it from.
 */
router.post(
	'/auth/forgot',
	authLimit,
	handle(async req => {
		const body = check(Joi.object({ email: Joi.string().trim().lowercase().email().required(), returnTo: Joi.string().trim().max(2000).allow('') }), req.body);
		if (!(await canEmailCustomers(req.project)))
			throw new TenancyError(409, 'This site can’t send emails yet, so a password can’t be reset here — contact the business.', 'mail_not_set_up');
		const scope = currentScope();
		const project = req.project;
		const apiBase = apiOrigin(req);
		later(() => runInScope(scope!, () => sendResetLink(req.app, project, { email: body.email, returnTo: body.returnTo, apiBase })));
		return { message: 'If there’s an account for that email, a link to choose a new password is on its way.' };
	})
);

router.post(
	'/auth/reset',
	authLimit,
	handle(async req => {
		const body = check(Joi.object({ token: Joi.string().trim().max(2000).required(), password }), req.body);
		const row = await resetPassword(req.app, req.project, body.token, body.password);
		const now = (await currentAccount(req.app, req.project, row.toObject())) || row.toObject();
		return { token: row.generateToken(), customer: await answerCustomer(req, now) };
	})
);

/*
 * Change password while signed in: the current password stands in for the
 * emailed link. Every other device is signed out; this one gets a new token.
 */
router.post(
	'/auth/change-password',
	authLimit,
	handle(async req => {
		const customer = await signedIn(req);
		const body = check(Joi.object({ currentPassword: Joi.string().max(200).required(), password }), req.body);
		const row: any = await ProjectCustomer.findById(customer._id).select('+password');
		if (!row || row.isActive === false || !(await row.checkPassword(body.currentPassword))) throw new TenancyError(400, 'Your current password isn’t right.');
		row.password = body.password;
		row.tokenVersion = (row.tokenVersion || 0) + 1;
		await row.save();
		const now = (await currentAccount(req.app, req.project, row.toObject())) || row.toObject();
		return { token: row.generateToken(), customer: await answerCustomer(req, now) };
	})
);

router.post(
	'/auth/logout-everywhere',
	handle(async req => {
		const customer = await signedIn(req);
		await ProjectCustomer.updateOne({ _id: customer._id }, { $inc: { tokenVersion: 1 } });
		return { message: 'Signed out everywhere' };
	})
);

/* ------------------------------------------------- analytics (websites) */

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|pingdom|monitor|curl|wget|python|axios|node-fetch/i;
const trackLimit = rateLimit({ name: 'public-track', windowMs: 60 * 1000, max: 120 });

/** The site the event came from is one of the project's domains (any, when it lists none). */
const fromOwnSite = (req: any) => {
	const domains: string[] = req.project.domains || [];
	if (!domains.length) return true;
	const source = String(req.headers.origin || req.headers.referer || '');
	let host = '';
	try {
		host = new URL(source).host.toLowerCase();
	} catch {
		return false;
	}
	if (process.env.NODE_ENV !== 'production' && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return true;
	const bare = host.replace(/^www\./, '');
	return domains.some(d => {
		const dom = d.toLowerCase().replace(/^www\./, '');
		return bare === dom || bare.endsWith(`.${dom}`);
	});
};

router.post(
	'/track',
	trackLimit,
	// sendBeacon posts text/plain (a JSON content type would need a preflight it can't make).
	express.text({ type: 'text/plain', limit: '64kb' }),
	handle(async (req, res) => {
		res.status(202);
		if (!['website', 'ecommerce'].includes(req.project.type)) return { ok: false };
		// Sent on by the mint-edge Worker (SC-10), whose own address is what reaches us: the visitor's. No more
		// trusted than the rest of a page view (anyone with the public key can send one); used only for analytics.
		// Through Connect Vercel's rewrite (SC-18) Vercel itself sends the visitor's address (a spoofed X-Forwarded-For is dropped there).
		const viaVercel = String(req.headers['x-mint-edge'] || '').startsWith('vercel') ? String(req.headers['x-vercel-forwarded-for'] || '').split(',')[0].trim() : '';
		const viaEdge = String(req.headers['x-mint-visitor-ip'] || '').trim() || viaVercel;
		// request-ip's middleware defines req.clientIp as a getter.
		if (viaEdge && /^[0-9a-f.:]{3,45}$/i.test(viaEdge)) Object.defineProperty(req, 'clientIp', { value: viaEdge, configurable: true });
		// Bots are kept now, marked (WO-61): Analytics leaves them out and the Bots tab shows them.
		if (!fromOwnSite(req)) return { ok: true }; // quietly dropped
		let body: any = req.body;
		if (typeof body === 'string') {
			try {
				body = JSON.parse(body);
			} catch {
				return { ok: false };
			}
		}
		if (!Array.isArray(body?.events) || !body.events.length) return { ok: true };
		// Who, where, on what, from where (WO-56) — visitorAnalytics.function.ts.
		const docs = await recordBatch(req, body);
		// Page views to Meta's Conversions API too, when it's on (WO-38) — a person's only.
		if (!docs[0]?.bot) forwardPageviews(req.project, visitorOf(req, body), docs.filter((d: any) => d.type === 'pageview'));
		return { ok: true, recorded: docs.length };
	})
);

/**
 * POST /track/crawl — a page a bot asked for, from the mint-edge Worker in front of the site (WO-61), with the bot's
 * own browser name and address: { path, status }. Only bots by name are kept (recordCrawl). The Worker sends it
 * after the page has gone out, so a slow answer here never slows the site.
 */
router.post(
	'/track/crawl',
	express.json({ limit: '4kb' }),
	handle(async req => {
		if (!['website', 'ecommerce'].includes(req.project.type)) return { ok: false };
		if (!/^\d+\.\d+/.test(String(req.headers['x-mint-edge'] || ''))) throw new TenancyError(403, 'Only the mint-edge Worker sends crawls');
		const ip = String(req.headers['x-mint-visitor-ip'] || '').trim();
		const body: any = req.body || {};
		const doc = await recordCrawl(req, {
			path: typeof body.path === 'string' ? body.path : undefined,
			status: Number(body.status) || undefined,
			via: 'edge',
			ip: /^[0-9a-f.:]{3,45}$/i.test(ip) ? ip : undefined,
		});
		return { ok: true, recorded: doc ? 1 : 0 };
	})
);

/** robots.txt, sitemap.xml and link-preview heads asked for straight from here (Connect Vercel's rules) — by bots, logged (WO-61). */
const logCrawl = (req: any, via: string, path: string) => {
	if (String(req.headers['x-mint-edge'] || '').match(/^\d/)) return; // the Worker asking for itself; it reports the bot's own visit
	const viaVercel = String(req.headers['x-mint-edge'] || '').startsWith('vercel') ? String(req.headers['x-vercel-forwarded-for'] || '').split(',')[0].trim() : '';
	recordCrawl(req, { path, via, ip: viaVercel || undefined }).catch(e => console.error('recordCrawl:', e?.message));
};

/* --------------------------------------------- the site API (websites) */

/**
 * For website projects (WO-18): the site in one or two calls instead of
 * stitching the kit's models together. Read-only, published records only.
 *
 *   GET /site                      the site settings (WebsiteSettings, flat), its menu, and its
 *                                  configuration (tags, code, SEO, redirects, headers — WO-34, WO-38)
 *   GET /site/tags                 what /public/track.js injects: the tags and custom code
 *   GET /site/head?path=/about     one page's SEO by its address, for a site built anywhere (site-connect SC-02)
 *   GET /site/edge                 what the mint-edge Worker in front of a site needs (site-connect SC-10)
 *   GET /site/robots.txt           robots.txt from the indexing settings, or the whole file as written
 *                                  (X-Mint-Robots: custom, docs/seo SEO-09)
 *   GET /site/sitemap.xml          the published pages and template pages' records (not hidden from search);
 *                                  ?origin=https://…, ?part=2 past 5,000 addresses (docs/seo SEO-08)
 *   GET /pages/by-path?path=/about  a published page, its SEO, and its visible
 *                                  published contents in priority order
 *   GET /web-contents/by-slug/:slug one published content by its slug (docs/cms D1) —
 *                                  its type, its words and the blocks added under it
 *
 * Built on the kit's models (website kit routes); a site that renamed or
 * removed them gets 404 here and can use the per-model routes instead.
 */
const kitModel = async (req: any, route: string) => {
	await syncDynamicModels({ app: req.app });
	const def: any = (await publicDefs()).get(route);
	return def ? { def, Model: compiledModel(def.name) } : null;
};

const menuOf = async (req: any) => {
	const pages = await kitModel(req, 'pages');
	if (!pages?.Model) return [];
	const list: any[] = await pages.Model.find({ status: 'published', showInMenu: { $ne: false } }, { name: 1, path: 1, parent: 1, priority: 1 })
		.sort({ priority: -1, name: 1 })
		.lean();
	return list.map(p => ({ _id: String(p._id), name: p.name, path: p.path, parent: p.parent ? String(p.parent) : null }));
};

/**
 * A store's settings its own website needs (docs/ecommerce EC-16a): the currency, whether guests may check out
 * (off: sign in first), whether stock may go below zero (on: nothing shows as out of stock), and delivery rates.
 */
router.get(
	'/store',
	handle(async (req: any, res: any) => {
		if (req.project.type !== 'ecommerce') throw new TenancyError(404, 'Only e-commerce projects have a store');
		const view = await commerceView(req.project);
		if (view.status !== 'ready') throw new TenancyError(409, 'This store isn’t set up yet', 'store_not_ready');
		const a = view.answers;
		res.setHeader('Cache-Control', 'public, max-age=30');
		return {
			currency: a.store.currency,
			guestCheckout: a.store.guestCheckout !== false,
			negativeStock: !!a.store.negativeStock,
			variations: !!a.products.variations,
			delivery: { enabled: !!a.delivery.enabled, rates: a.delivery.enabled ? a.delivery.rates.map(r => ({ name: r.name, amount: r.amount })) : [] },
		};
	})
);

/**
 * Orders placed on a store's website (docs/ecommerce EC-23). The browser sends what was picked and who it's for —
 * never prices: the store prices the order, takes the stock and numbers it (WEB-00001). A buyer finds their order
 * again by its id and the phone on it.
 *
 *   POST /store/orders        { lines: [{ product | variant, quantity }], customerName, phone, email?, address, area, city?,
 *                               landmark?, slot?, note?, paymentMethod?, couponCode? } → the order, as its buyer sees it
 *   GET  /store/orders/:id    ?phone=…  the order (the same 404 for a wrong id or phone)
 */
const storeOrderLimit = rateLimit({ name: 'public-store-orders', windowMs: 10 * 60 * 1000, max: 30 });
const storeTrackLimit = rateLimit({ name: 'public-store-track', windowMs: 10 * 60 * 1000, max: 40 });

router.post(
	'/store/orders',
	storeOrderLimit,
	handle(async (req: any) => {
		if (req.project.type !== 'ecommerce') throw new TenancyError(404, 'Only e-commerce projects have a store');
		const store = await storeOf();
		const customer = await customerOf(req);
		if (!customer && store.answers.store.guestCheckout === false) throw new TenancyError(401, 'Please sign in to place your order.', 'customer_required');
		const b = req.body || {};
		// The shopper's searches (docs/search SI18): the ids the storefront kept, and track.js's visitor id.
		const search = { ...(b.search && typeof b.search === 'object' ? b.search : {}), visitor: b.search?.visitor || req.headers['x-mint-visitor'] };
		const id = await createWebsite(
			store,
			{ ...b, search, email: customer?.email || b.email, paymentMethod: b.paymentMethod === 'cod' || !b.paymentMethod ? 'cod' : String(b.paymentMethod) },
			{ project: req.project, by: customer ? `Website · ${customer.email}` : 'Website' }
		);
		return publicOrder(await store.M('order').findById(id).lean());
	})
);

router.get(
	'/store/my/orders',
	handle(async (req: any) => {
		if (req.project.type !== 'ecommerce') throw new TenancyError(404, 'Only e-commerce projects have a store');
		return myWebsiteOrders(await storeOf(), (await signedIn(req)).email, req.query);
	})
);

router.get(
	'/store/my/orders/:id',
	handle(async (req: any) => {
		if (req.project.type !== 'ecommerce') throw new TenancyError(404, 'Only e-commerce projects have a store');
		return myWebsiteOrder(await storeOf(), (await signedIn(req)).email, req.params.id);
	})
);

router.get(
	'/store/orders/:id',
	storeTrackLimit,
	handle(async (req: any) => {
		if (req.project.type !== 'ecommerce') throw new TenancyError(404, 'Only e-commerce projects have a store');
		return trackWebsite(await storeOf(), req.params.id, req.query.phone);
	})
);

/**
 * Wishlist and views (docs/ecommerce CARTS_AND_WISHLISTS). A guest keeps hearts in their browser and sends them
 * on sign-in; the store counts each product's wishes and page views itself.
 *
 *   GET    /store/my/wishlist         the signed-in customer's wishlist, with each product as it is now
 *   POST   /store/my/wishlist         { product (id or slug), variant? } add (asking again is fine)
 *   DELETE /store/my/wishlist/:id     take one away
 *   POST   /store/my/wishlist/merge   { items: [{ product, variant? }] } a guest's hearts on sign-in → the wishlist
 *   POST   /store/products/:id/view   counts one view of a product's page (id or web address)
 */
const storeWishLimit = rateLimit({ name: 'public-store-wishlist', windowMs: 10 * 60 * 1000, max: 120 });
const storeViewLimit = rateLimit({ name: 'public-store-views', windowMs: 10 * 60 * 1000, max: 300 });
const ecommerce = (req: any) => {
	if (req.project.type !== 'ecommerce') throw new TenancyError(404, 'Only e-commerce projects have a store');
};

router.get('/store/my/wishlist', handle(async (req: any) => (ecommerce(req), myWishlist(await storeOf(), await signedIn(req)))));
router.post('/store/my/wishlist/merge', storeWishLimit, handle(async (req: any) => (ecommerce(req), mergeWishlist(await storeOf(), await signedIn(req), req.body?.items))));
router.post('/store/my/wishlist', storeWishLimit, handle(async (req: any) => (ecommerce(req), addToWishlist(await storeOf(), await signedIn(req), req.body || {}))));
router.delete('/store/my/wishlist/:id', storeWishLimit, handle(async (req: any) => (ecommerce(req), removeFromWishlist(await storeOf(), await signedIn(req), req.params.id))));
router.post('/store/products/:id/view', storeViewLimit, handle(async (req: any) => (ecommerce(req), viewProduct(await storeOf(), req.params.id))));

/**
 * Store search (docs/search SI-05): ranked products with typos, Bangla / Banglish, filters and their counts; no
 * words = a category page. The query string is described in functions/commerce/search/http.ts. `explain=1` (each
 * result's score, broken down) only with a server key. Answers can be cached 30 s (the index version is the key).
 *
 *   GET /store/search            { doc: [cards], total, page, limit, totalPages, facets?, query: { words, typos }, ms }
 *   GET /store/search/suggest?q  { queries, products, categories, brands, ms }
 *
 * A search with words is logged (SI17) and answers with its `searchId`; send `visitor` and `session` (track.js's
 * MintAnalytics.visitorId / sessionId) in the query string so clicks and orders tie back to it.
 */
const storeSearchLimit = rateLimit({ name: 'public-store-search', windowMs: 60 * 1000, max: 120 });
const storeSuggestLimit = rateLimit({ name: 'public-store-suggest', windowMs: 60 * 1000, max: 600 });
const searchOn = async (req: any) => {
	ecommerce(req);
	if (!(await searchIsOn())) throw new TenancyError(404, 'This store’s search is switched off', 'search_off');
	return storeOf();
};
router.get(
	'/store/search',
	storeSearchLimit,
	handle(async (req: any, res: any) => {
		const store = await searchOn(req);
		const canExplain = !!(await serverKeyOf(req));
		const ask = await searchRequestOf(store, req.query || {}, { canExplain });
		const r = await storeSearch(store, ask);
		// A shopper's search is logged (SI17) and its id handed back; not a crawler's, the page renderer's or an explain.
		const who = { visitor: req.query?.visitor || req.headers['x-mint-visitor'], session: req.query?.session || req.headers['x-mint-session'] };
		const searchId = !ask.explain && !isRenderer(req) && !BOT.test(String(req.headers['user-agent'] || '')) ? logSearch(ask, r, who) : null;
		// An answer with a search id is the shopper's own: only their browser may keep it. A category page may be shared.
		res.setHeader('Cache-Control', ask.explain ? 'no-store' : searchId ? 'private, max-age=30' : 'public, max-age=30');
		return publicAnswer(store, searchId ? { ...r, searchId } : r);
	})
);
/**
 * What shoppers did with the store's search (SI17), sent by the storefront in small batches (sendBeacon, text/plain):
 *
 *   POST /store/search/events   { visitor?, session?, events: [{ type: 'click' | 'cart', searchId, product }
 *                                                             | { type: 'suggest', q, product?, searchId? }] }  ≤ 20
 *   GET  /store/search/popular  ?limit(≤20)&days(1–30)  { queries: [{ q, searches }] }: this week's top searches that
 *                               found something, each made by 3 visitors or more
 */
const storeSearchEventsLimit = rateLimit({ name: 'public-store-search-events', windowMs: 60 * 1000, max: 120 });
router.post(
	'/store/search/events',
	storeSearchEventsLimit,
	express.text({ type: 'text/plain', limit: '32kb' }),
	handle(async (req: any, res: any) => {
		await searchOn(req);
		res.status(202);
		if (BOT.test(String(req.headers['user-agent'] || '')) || !fromOwnSite(req)) return { ok: true, recorded: 0 }; // quietly dropped
		let body: any = req.body;
		if (typeof body === 'string') {
			try {
				body = JSON.parse(body);
			} catch {
				throw new TenancyError(400, 'The events must be JSON', 'search_invalid');
			}
		}
		const recorded = await recordEvents(body, { visitor: req.headers['x-mint-visitor'], session: req.headers['x-mint-session'] });
		return { ok: true, recorded };
	})
);
router.get(
	'/store/search/popular',
	storeSuggestLimit,
	handle(async (req: any, res: any) => {
		await searchOn(req);
		const limit = Math.min(Math.max(parseInt(req.query?.limit, 10) || 10, 1), 20);
		const days = Math.min(Math.max(parseInt(req.query?.days, 10) || 7, 1), 30);
		res.setHeader('Cache-Control', 'public, max-age=300');
		return { queries: await popularQueries({ days, limit }), days };
	})
);
router.get(
	'/store/search/suggest',
	storeSuggestLimit,
	handle(async (req: any, res: any) => {
		const store = await searchOn(req);
		res.setHeader('Cache-Control', 'public, max-age=30');
		return storeSuggest(store, String(req.query?.q ?? ''));
	})
);

// The site widgets switched on for this project, and their look (docs/widgets W-03) — read by mint.js.
router.get(
	'/widgets',
	handle(async (req: any, res: any) => {
		res.setHeader('Cache-Control', 'public, max-age=30');
		return publicWidgets(req.project);
	})
);

/* ------------------------------------------------ the shop (docs/widgets W-05) */

/**
 * The cart widget's API. The browser sends product ids, variant names and
 * quantities — never prices: every answer is priced from the catalogue
 * (functions/shop.function.ts). Needs the shop set up and the Cart widget on.
 *
 *   GET  /shop/products/:id      a product as the widgets show it (price, variants, stock)
 *   POST /cart/price             { lines }  a guest's cart (kept in their browser), priced
 *   GET  /cart                   the signed-in customer's cart
 *   PUT  /cart                   { lines }  replaces it
 *   POST /cart/merge             { lines }  adds a guest cart to it (on sign-in)
 */
const shopOf = async (req: any) => {
	const [shop, saved] = await Promise.all([loadShop(req.project), loadWidgets(req.project)]);
	if (!shop || !saved.widgets.cart?.enabled) throw new TenancyError(404, 'This site’s cart is switched off (Site setup → Widgets).', 'cart_off');
	return shop;
};

router.get(
	'/shop/products/:id',
	handle(async (req: any) => getProduct(req.app, await shopOf(req), String(req.params.id)))
);

router.post(
	'/cart/price',
	handle(async (req: any) => priceCart(req.app, await shopOf(req), cleanLines(req.body?.lines)))
);

router.get(
	'/cart',
	handle(async (req: any) => {
		const shop = await shopOf(req);
		return customerCart(req.app, shop, await signedIn(req));
	})
);

router.put(
	'/cart',
	handle(async (req: any) => {
		const shop = await shopOf(req);
		return setCustomerCart(req.app, shop, await signedIn(req), req.body?.lines);
	})
);

router.post(
	'/cart/merge',
	handle(async (req: any) => {
		const shop = await shopOf(req);
		return setCustomerCart(req.app, shop, await signedIn(req), req.body?.lines, true);
	})
);

router.get(
	'/site',
	handle(async req => {
		if (!['website', 'ecommerce'].includes(req.project.type)) throw new TenancyError(404, 'Not found');
		const doc = await loadSite(req.project, { req, cached: true });
		return {
			settings: publicSettings(doc),
			menu: await menuOf(req),
			config: publicConfig(req.project, doc),
		};
	})
);

const websiteOnly = (req: any) => {
	if (!['website', 'ecommerce'].includes(req.project.type)) throw new TenancyError(404, 'Not found');
};

router.get(
	'/site/tags',
	handle(async (req, res) => {
		websiteOnly(req);
		res.setHeader('Cache-Control', 'public, max-age=60');
		return siteTags(await loadSite(req.project, { req, cached: true }));
	})
);

/*
 * One page's SEO by its address, for a website built anywhere (docs/site-connect SC-02):
 *   GET /site/head?path=/about              JSON — tags (each `set` or `fill`), jsonLd, and the resolved `seo`
 *   GET /site/head?path=/about&format=html  the same as <head> tags, for the site's own server to print
 *   GET /site/head?path=/about&format=page  a whole head-only page — what link-preview bots get through Connect Vercel's
 *                                           rules (SC-18); never search engines
 */
router.get(
	'/site/head',
	handle(async (req: any, res) => {
		websiteOnly(req);
		const [doc, pages, seo] = await Promise.all([loadSite(req.project, { req, cached: true }), kitModel(req, 'pages'), kitModel(req, 'seo')]);
		const head = await siteHead(req.project, doc, { pages: pages?.Model, seo: seo?.Model }, req.query.path);
		res.setHeader('Cache-Control', 'public, max-age=60');
		if (req.query.format === 'html') {
			res.type('text/html').send(headHtml(head));
			return undefined;
		}
		if (req.query.format === 'page') {
			res.setHeader('X-Robots-Tag', 'noindex');
			logCrawl(req, 'head', String(req.query.path || '/').slice(0, 500));
			res.type('text/html').send(`<!doctype html>\n<html><head>\n<meta charset="utf-8">\n${headHtml(head)}</head><body></body></html>\n`);
			return undefined;
		}
		return head;
	})
);

/*
 * What the mint-edge Worker in front of a site needs (docs/site-connect SC-10): switched off or not, the domains it
 * may rewrite, the pages that are Mint's, redirects, and whether robots.txt / sitemap.xml come from Mint.
 */
router.get(
	'/site/edge',
	handle(async (req: any, res) => {
		websiteOnly(req);
		const [doc, pages, seo] = await Promise.all([loadSite(req.project, { req, cached: true }), kitModel(req, 'pages'), kitModel(req, 'seo')]);
		// The Worker's health ping (docs/seo-panel SP-09): it sends its version with every call.
		noteEdgePing(req.project, doc, req.headers['x-mint-edge']).catch(() => {});
		res.setHeader('Cache-Control', 'public, max-age=60');
		return siteEdge(req.project, doc, { pages: pages?.Model, seo: seo?.Model });
	})
);

router.get(
	'/site/robots.txt',
	handle(async (req, res) => {
		websiteOnly(req);
		const doc = await loadSite(req.project, { req, cached: true });
		res.setHeader('Cache-Control', 'public, max-age=300');
		// A file written in full (docs/seo SEO-09) is served exactly: the site adds nothing to it.
		res.setHeader('X-Mint-Robots', doc.seo?.robotsMode === 'custom' ? 'custom' : 'built');
		res.type('text/plain').send(robotsTxt(req.project, doc));
		logCrawl(req, 'robots', '/robots.txt');
		return undefined;
	})
);

router.get(
	'/site/sitemap.xml',
	handle(async (req, res) => {
		websiteOnly(req);
		const asked = String(req.query.origin || '').replace(/\/+$/, '');
		const doc = await loadSite(req.project, { req, cached: true });
		const origin = /^https?:\/\/[^\s/]+$/.test(asked) ? asked : siteOrigin(req.project, doc);
		const [pages, seo] = await Promise.all([kitModel(req, 'pages'), kitModel(req, 'seo')]);
		// Pages, every template page's records, extra addresses, images; numbered parts past 5,000 (docs/seo SEO-08).
		const entries = await sitemapEntries({ doc, origin, pagesModel: pages?.Model, seoModel: seo?.Model });
		const xmlText = sitemapResponse(origin, entries, req.query.part);
		if (xmlText === null) throw new TenancyError(404, 'No such part of the sitemap');
		logCrawl(req, 'sitemap', req.query.part ? `/sitemap.xml?part=${String(req.query.part).slice(0, 6)}` : '/sitemap.xml');
		res.setHeader('Cache-Control', 'public, max-age=300');
		res.type('application/xml').send(xmlText);
		return undefined;
	})
);

router.get(
	'/pages/by-path',
	handle(async req => {
		if (!['website', 'ecommerce'].includes(req.project.type)) throw new TenancyError(404, 'Not found');
		const path = String(req.query.path || '/').trim() || '/';
		const [pages, seo, contents] = await Promise.all([kitModel(req, 'pages'), kitModel(req, 'seo'), kitModel(req, 'web-contents')]);
		if (!pages?.Model) throw new TenancyError(404, 'Not found');
		const page: any = await pages.Model.findOne({ path, status: 'published' }).lean();
		if (!page) throw new TenancyError(404, 'No published page at that path');
		const [seoDoc, blocks]: any = await Promise.all([
			seo?.Model ? seo.Model.findOne({ page: page._id }).lean() : null,
			// What's published (Contents keeps drafts until Publish, docs/cms D5), in the page's order.
			contents?.Model
				? liveFind(contents.def, contents.Model, { query: { page: page._id, archivedAt: null, status: 'published', isVisible: { $ne: false } }, sort: { order: 1, priority: -1, createdAt: 1 }, limit: 500 })
				: [],
		]);
		return {
			page: shape(page, pages.def),
			seo: seoDoc ? shape(seoDoc, seo!.def) : null,
			contents: (blocks || []).map((b: any) => shape(b, contents!.def)),
		};
	})
);

router.get(
	'/web-contents/by-slug/:slug',
	handle(async req => {
		if (!['website', 'ecommerce'].includes(req.project.type)) throw new TenancyError(404, 'Not found');
		const contents = await kitModel(req, 'web-contents');
		if (!contents?.Model) throw new TenancyError(404, 'Not found');
		const slug = String(req.params.slug || '').trim().toLowerCase();
		// What's published, like by-path's contents: a draft, a hidden or a removed one isn't there.
		const doc: any = await liveFindOne(contents.def, contents.Model, { query: { slug, archivedAt: null, status: 'published', isVisible: { $ne: false } } });
		if (!doc) throw new TenancyError(404, 'No published content with that slug');
		return shape(doc, contents.def);
	})
);

/**
 * The site builder's render call (docs/site-builder D8, "Render API"): one
 * published page of a builder site with everything the renderer needs —
 * site, design, layout, tree, SEO, menu, page links, tags, widgets.
 * 404 { error: 'not-found' } when nothing is published at the path.
 */
/* ------------------------------------------------------------ the chatbot (docs/chatbot D8) */

// A visitor on the project's website: 20 messages in 10 minutes from one address. A server key (the site's own server
// passing its visitors on, or Messenger / Instagram) skips it — that server limits its own visitors.
const chatLimit = rateLimit({ name: 'public-chatbot', windowMs: 10 * 60 * 1000, max: 20, skip: (req: any) => String(req.headers['x-api-key'] || req.headers.authorization || '').includes('mint_sk_') });
const CHAT_VISITOR = /^[A-Za-z0-9_:-]{6,120}$/;
const CHAT_CHANNELS = ['website', 'messenger', 'instagram', 'whatsapp', 'other'];

/** How chat.js draws the bubble (CB-09), with the defaults filled in. */
const chatLook = (s: any) => {
	const b = s?.bubble || {};
	return {
		color: /^#[0-9a-fA-F]{6}$/.test(b.color || '') ? b.color : '#111111',
		position: b.position === 'left' ? 'left' : 'right',
		label: String(b.label || '').slice(0, 40),
		openAfter: Number.isFinite(b.openAfter) && b.openAfter > 0 ? Math.min(b.openAfter, 600) : 0,
		show: b.show !== false,
		icon: ['bubble', 'round', 'dots', 'sparkle', 'headset', 'smile', 'help'].includes(b.icon) ? b.icon : '',
		font: ['system', 'serif', 'rounded', 'mono'].includes(b.font) ? b.font : '',
		radius: ['slight', 'rounded', 'pill'].includes(b.radius) ? b.radius : 'square',
	};
};

/** A browser on another site may not use the project's chatbot (it would spend the project's AI credit). */
const chatOriginOk = (req: any) => {
	const origin = String(req.headers.origin || '');
	if (!origin) return true;
	let host = '';
	try {
		host = new URL(origin).hostname.toLowerCase();
	} catch {
		return false;
	}
	if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost')) return true;
	const domains: string[] = (req.project.domains || []).map((d: string) => String(d).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, ''));
	if (!domains.length) return true;
	const bare = host.replace(/^www\./, '');
	return domains.some(d => bare === d || bare.endsWith(`.${d}`));
};

// The chatbot's settings a website needs to draw its chat: name, greeting — whether it answers at all.
router.get(
	'/chatbot',
	handle(async (req: any) => {
		const s: any = await settingsWithKeys();
		const on = !!(req.project.chatbotEnabled && s?.live);
		// Voice follows the chat: off when the chat is off, or past today's voice limit (chat.js hides the mic, text goes on)
		const voice = on ? publicVoice(s) : { on: false };
		if (voice.on && (await overLimit(s?.voice?.dailyMinutes))) Object.assign(voice, { on: false, limit: true });
		return { on, name: botName(s), greeting: botGreeting(s), look: chatLook(s), voice };
	})
);

// One visitor's website chat so far (CB-07): chat.js shows it again on the next page. The visitor id is the secret —
// it lives only in that browser's localStorage.
router.get(
	'/chatbot/thread',
	handle(async (req: any) => {
		if (!chatOriginOk(req)) throw new TenancyError(403, 'This site isn’t one of the project’s domains.', 'origin_not_allowed');
		const visitor = String(req.query?.visitorId || '');
		if (!CHAT_VISITOR.test(visitor)) throw new TenancyError(400, 'visitorId: 6–120 letters, digits, - _ or :');
		const m = await chatModels();
		if (!m) return { conversation: null, messages: [] };
		const convo: any = await m.conversations.findOne({ externalId: `website:${visitor}` }, { _id: 1 }).lean();
		if (!convo) return { conversation: null, messages: [] };
		const rows: any[] = (await m.messages.find({ conversation: convo._id }, { role: 1, text: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(60).lean()).reverse();
		return { conversation: String(convo._id), messages: rows.map(r => ({ role: r.role, text: r.text, at: r.createdAt })) };
	})
);

// One message → the reply. Website visitors with the project key; other channels need a server key.
router.post(
	'/chatbot/chat',
	chatLimit,
	handle(async (req: any) => {
		const channel = String(req.body?.channel || 'website');
		if (!CHAT_CHANNELS.includes(channel)) throw new TenancyError(400, 'Unknown channel');
		const key = await serverKeyOf(req);
		if (!key && sendsServerKey(req) && String(req.headers['x-api-key'] || req.headers.authorization || '').includes('mint_sk_'))
			throw new TenancyError(401, 'That server key isn’t valid — it may have been revoked.', 'key_invalid');
		if (channel !== 'website' && !key) throw new TenancyError(401, 'Only your server (with a server key) can send messages for this channel.', 'key_required');
		if (!key && !chatOriginOk(req)) throw new TenancyError(403, 'This site isn’t one of the project’s domains.', 'origin_not_allowed');
		const visitor = String(req.body?.visitorId || req.body?.externalId || '');
		if (!CHAT_VISITOR.test(visitor)) throw new TenancyError(400, 'visitorId: 6–120 letters, digits, - _ or :');
		const text = String(req.body?.message || '').trim().slice(0, channel === 'website' ? 1000 : 2000);
		if (!text) throw new TenancyError(400, 'Write a message first.');
		const name = key ? String(req.body?.name || '').slice(0, 120) : '';
		const page = String(req.body?.page || '').slice(0, 200);
		return chatbotReply({ project: req.project, channel, externalId: visitor, text, name, page: page || channel });
	})
);

/* ---- voice (docs/voice D4, D5, D8): the visitor's recording in, the bot's own message out */

const speakLimit = rateLimit({ name: 'public-chatbot-speak', windowMs: 10 * 60 * 1000, max: 40 });
const VOICE_OFF = (m = 'Voice isn’t available right now — you can keep typing.') => new TenancyError(409, m, 'voice_off');

/** A visitor's recording: 16 kHz mono 16-bit WAV, up to 60 s. Returns its length in seconds. */
const wavSeconds = (b: Buffer): number => {
	if (b.length < 1000 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new TenancyError(400, 'That recording isn’t a WAV file.');
	const rate = b.readUInt32LE(24);
	const channels = b.readUInt16LE(22);
	const bits = b.readUInt16LE(34);
	if (b.readUInt16LE(20) !== 1 || channels !== 1 || bits !== 16 || rate !== 16000) throw new TenancyError(400, 'The recording must be 16 kHz mono 16-bit WAV.');
	return (b.length - 44) / (rate * 2);
};

// One spoken turn: WAV in → what was heard → the bot's reply (saved like a typed one, via: 'voice')
router.post(
	'/chatbot/talk',
	chatLimit,
	express.raw({ type: ['audio/wav', 'audio/x-wav', 'audio/wave', 'application/octet-stream'], limit: '2mb' }),
	handle(async (req: any) => {
		if (!chatOriginOk(req)) throw new TenancyError(403, 'This site isn’t one of the project’s domains.', 'origin_not_allowed');
		const visitor = String(req.headers['x-visitor'] || '');
		if (!CHAT_VISITOR.test(visitor)) throw new TenancyError(400, 'x-visitor: 6–120 letters, digits, - _ or :');
		const wav: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
		const seconds = wavSeconds(wav);
		if (seconds > 62) throw new TenancyError(400, 'That recording is too long.');
		const s: any = await settingsWithKeys();
		if (!req.project.chatbotEnabled || !s?.live || !voiceReady(s) || s.voice.hear.provider === 'browser') throw VOICE_OFF();
		if (await overLimit(s.voice.dailyMinutes)) throw VOICE_OFF('Voice is resting until tomorrow — you can keep typing.');
		let heard = '';
		try {
			heard = await voiceHear(s, wav);
		} catch (e: any) {
			if (e instanceof VoiceError) {
				console.error('voice hear:', e.message);
				throw new TenancyError(502, 'I couldn’t make that out right now — please try again or type it.', 'voice_failed');
			}
			throw e;
		}
		await addUsage(seconds);
		if (!heard) return { heard: '', reply: null, speak: false };
		const out: any = await chatbotReply({ project: req.project, channel: 'website', externalId: visitor, text: heard, page: String(req.query?.page || 'website').slice(0, 200), via: 'voice' });
		const reply = out.reply ? { id: out.messageId || '', text: out.reply } : null;
		return { heard: heard.slice(0, 1000), reply, conversation: out.conversation || null, speak: !!(reply?.id && s.voice.speak.provider !== 'browser') };
	})
);

// The bot's own message, spoken — only a message the bot wrote in the caller's own chat (D5), never free text
router.get(
	'/chatbot/speak/:messageId',
	speakLimit,
	handle(async (req: any, res: any) => {
		if (!chatOriginOk(req)) throw new TenancyError(403, 'This site isn’t one of the project’s domains.', 'origin_not_allowed');
		const visitor = String(req.query?.visitor || '');
		const id = String(req.params.messageId || '');
		if (!CHAT_VISITOR.test(visitor) || !mongoose.isValidObjectId(id)) throw new TenancyError(404, 'Nothing to say.');
		const s: any = await settingsWithKeys();
		if (!req.project.chatbotEnabled || !s?.live || !voiceReady(s) || s.voice.speak.provider === 'browser') throw VOICE_OFF();
		if (await overLimit(s.voice.dailyMinutes)) throw VOICE_OFF('Voice is resting until tomorrow — you can keep reading.');
		const m = await chatModels();
		const convo: any = m ? await m.conversations.findOne({ externalId: `website:${visitor}` }, { _id: 1 }).lean() : null;
		const msg: any = convo ? await m!.messages.findOne({ _id: id, conversation: convo._id, role: 'assistant' }, { text: 1 }).lean() : null;
		if (!msg) throw new TenancyError(404, 'Nothing to say.');
		let spoken;
		try {
			spoken = await voiceSpeak(s, msg.text, { cacheKey: String(req.project._id) });
		} catch (e: any) {
			if (e instanceof VoiceError) {
				console.error('voice speak:', e.message);
				throw new TenancyError(502, 'I couldn’t speak that right now.', 'voice_failed');
			}
			throw e;
		}
		await addUsage(spokenSeconds(String(msg.text).length));
		res.set({ 'Content-Type': spoken.mime || 'audio/mpeg', 'Cache-Control': 'private, max-age=3600', 'Content-Length': String(spoken.audio.length) });
		res.send(spoken.audio);
	})
);

// The team wrote in a chat outside Mint (Meta Business Suite): the bot pauses there. Server key only.
router.post(
	'/chatbot/staff',
	handle(async (req: any) => {
		if (!(await serverKeyOf(req))) throw new TenancyError(401, 'This needs a server key.', 'key_required');
		const channel = String(req.body?.channel || '');
		const visitor = String(req.body?.visitorId || req.body?.externalId || '');
		if (!CHAT_CHANNELS.includes(channel) || !CHAT_VISITOR.test(visitor)) throw new TenancyError(400, 'channel and visitorId are needed');
		return chatbotStaff({ channel, externalId: visitor, text: String(req.body?.message || '') });
	})
);

router.get('/render', async (req: any, res: any) => {
	try {
		await ensureProjectKey(req.project); // the page's scripts carry it (docs/api-builder D14)
		const out = await renderPage({ project: req.project, path: req.query.path, apiBase: apiOrigin(req), query: { page: req.query.page } });
		res.setHeader('Cache-Control', 'public, max-age=30');
		res.json(out);
	} catch (e: any) {
		if (e instanceof NotFound) return res.status(404).json({ error: 'not-found' });
		console.error('site render:', e);
		res.status(500).json({ error: 'render-failed' });
	}
});

/* ---------------------------------------------- checkout (docs/widgets W-06) */

/**
 *   GET  /checkout/options     the ways to pay switched on: { methods: [{ provider, name, mode }] }
 *   POST /checkout             { provider, email, name?, phone?, address?, note?, lines? (guests) }
 *                              → { ref, order, amount, currency, redirectUrl } — send the buyer to redirectUrl
 *   GET  /checkout/:ref        the thank-you page's question: { status, order, amount, lines… }
 *   GET  /shop/orders          the signed-in customer's own orders (the My orders widget)
 * Prices come from the catalogue; a cart that changed answers 409 with the new cart.
 */
/* ---------------------------------------------------------- marketing */

/**
 * Marketing contacts (docs/marketing/EMAIL_SMS.md §20, ES-14).
 *   POST /marketing/signup            { email?, phone?, name?, agreed? }  → { ok, confirm }: the Sign-up form, from the website
 * With a server key only:
 *   GET  /marketing/contacts?email= | ?phone=
 *   POST /marketing/contacts          { email?, phone?, name?, details?, groups?, agreed }  → { added, contact }
 *   POST /marketing/contacts/stop     { email?, phone?, channels? }
 *   GET  /marketing/groups
 */
const signUpLimit = rateLimit({ name: 'public-signup', windowMs: 10 * 60 * 1000, max: 15 });
router.post(
	'/marketing/signup',
	signUpLimit,
	handle(async (req: any) => {
		if (!fromOwnSite(req)) throw new TenancyError(403, 'This form belongs to another website.', 'wrong_site');
		return signUp(req);
	})
);
router.get('/marketing/contacts', handle(async (req: any) => apiGetContact(req)));
router.post('/marketing/contacts', handle(async (req: any) => apiPutContact(req)));
router.post('/marketing/contacts/stop', handle(async (req: any) => apiStopContact(req)));
router.get('/marketing/groups', handle(async (req: any) => apiGroups(req)));

const checkoutLimit = rateLimit({ name: 'public-checkout', windowMs: 10 * 60 * 1000, max: 30 });

router.get(
	'/checkout/options',
	handle(async (req: any) => checkoutOptions(req.project))
);

router.post(
	'/checkout',
	checkoutLimit,
	handle(async (req: any) => checkout({ app: req.app, project: req.project, customer: await customerOf(req), body: req.body || {}, apiOrigin: apiOrigin(req) }))
);

router.get(
	'/shop/orders',
	handle(async (req: any) => customerOrders(req.app, req.project, await signedIn(req)))
);

router.get(
	'/checkout/:ref',
	handle(async (req: any) => paymentStatus(String(req.params.ref || '')))
);

/* ------------------------------------------------------- model routes */

/*
 * Every other address is one of the project's endpoints (docs/api-builder):
 * a model's standard ones (/<route>, /<route>/:id — kept in step with its
 * `publicApi`) and the custom ones made in the panel's API pages. One handler
 * matches the call to an endpoint, checks who may call it, and runs its action
 * with its rules: the records it reaches, the fields it writes and shows.
 */

type Ctx = {
	ep: any;
	id?: string;
	def: any;
	Model: mongoose.Model<any>;
	customer: any | null;
	settings: Record<string, any>;
	formulas: any[];
	/** The caller's server key — looked up once, when something needs it. */
	key?: any;
};

/** Signed-in endpoints limited to some customer roles (W-26) admit only customers with one of them. */
const roleAdmits = (ep: any, customer: any) => {
	const roles: string[] = ep?.access?.who === 'customer' ? ep.access?.customerRoles || [] : [];
	return !roles.length || (!!customer?.customerRole && roles.includes(customer.customerRole));
};

/** The project's endpoints, shared between calls (scopeReads): read them, never change them. */
const projectEndpoints = (): Promise<any[]> => sharedRead('endpoints', () => ApiEndpoint.find({}).lean().exec() as any);

/** The endpoint answering this call — or 404, 401 (sign in / a server key), 403 (a customer role it doesn't admit), as its "who" says. */
const open = async (req: any): Promise<Ctx> => {
	await sharedRead('endpoints-ready', ensureEndpoints);
	const endpoints: any[] = (await projectEndpoints()).filter(e => e.enabled);
	const hit = matchEndpoint(endpoints, req.method, req.path);
	if (!hit) throw new TenancyError(404, 'Not found');
	const { ep, id } = hit;
	if (req.apiLog) req.apiLog.endpoint = ep;
	// Every call it answered, refused ones too — as its Logs tab shows them (AB-06).
	ApiEndpoint.updateOne({ _id: ep._id }, { $inc: { 'stats.calls': 1 }, $set: { 'stats.lastCalledAt': new Date() } }).catch(() => undefined);
	await syncDynamicModels({ app: req.app });
	const def: any = (await projectDefs()).find(d => d.route === ep.model && d.active !== false);
	const Model = def && compiledModel(def.name);
	if (!def || !Model) throw new TenancyError(404, 'Not found');
	if (id !== undefined && !isId(id)) throw new TenancyError(404, 'Not found');
	const customer = await customerOf(req);
	if (ep.access?.who === 'customer' && !customer) throw new TenancyError(401, 'Sign in first.', 'customer_required');
	if (!roleAdmits(ep, customer)) throw new TenancyError(403, 'Your account can’t use this.', 'customer_role_required');
	const key = ep.access?.who === 'key' ? await serverKeyOf(req) : null;
	if (ep.access?.who === 'key' && !key)
		throw new TenancyError(401, sendsServerKey(req) ? 'That server key isn’t valid — it may have been revoked.' : 'This endpoint needs a server key.', 'key_required');
	if (key && req.apiLog) req.apiLog.key = key;
	// The route's settings as the panels use them (a published copy, or generated) — for formulas.
	const published = await getActiveSettings(def.route);
	const settings = published?.data ? dataToSettings(published.data) : generateSettings(def, makeTargetLookup(req.app, [def]));
	return { ep, id, def, Model, customer, settings, formulas: formulasOf(settings), ...(key && { key }) };
};

/** The caller's valid server key, or null. */
const keyOf = async (req: any, ctx: Ctx) => {
	if (ctx.key === undefined) {
		ctx.key = await serverKeyOf(req);
		if (ctx.key && req.apiLog) req.apiLog.key = ctx.key;
	}
	return ctx.key;
};

/**
 * `status=draft` (docs/cms D10, CMS-09): a drafts model's records as they are,
 * never-published ones too — for a server, so a server key only (a preview
 * link will come with CMS-08). `_status` always works; `status` too when the
 * model has no field of that name (then `status` filters that field).
 */
const statusParam = (def: any) => (def.fields.some((f: any) => f.key === 'status') ? '_status' : 'status');
const draftsAsked = async (req: any, ctx: Ctx) => {
	const raw = req.query._status ?? (statusParam(ctx.def) === 'status' ? req.query.status : undefined);
	if (raw === undefined || raw === '' || raw === 'published') return false;
	if (raw !== 'draft') throw new TenancyError(400, `${req.query._status !== undefined ? '_status' : 'status'} is published (the default) or draft`);
	if (!(await keyOf(req, ctx)))
		throw new TenancyError(
			401,
			sendsServerKey(req) ? 'That server key isn’t valid — it may have been revoked.' : 'Drafts aren’t public — send a server key (x-api-key) with status=draft.',
			'key_required'
		);
	return isDraftModel(ctx.def);
};

/**
 * What a linked record shows this caller (populate): its model's standard Read
 * one endpoint (or List) — who may call it, its rules and fields. Null → the
 * name only. Asked once per model per call.
 */
const accessFor = (req: any, ctx: Ctx): Access => {
	const seen = new Map<string, any>();
	return async (target: any) => {
		if (seen.has(target.route)) return seen.get(target.route);
		let out: any = null;
		if (target.publicApi?.enabled) {
			const eps: any[] = (await projectEndpoints()).filter(e => e.model === target.route && e.standard && e.enabled);
			const ep = eps.find(e => e.action === 'get') || eps.find(e => e.action === 'list');
			const who = ep?.access?.who || 'anyone';
			const may = ep && (who === 'anyone' || (who === 'customer' && ctx.customer && roleAdmits(ep, ctx.customer)) || (who === 'key' && (await keyOf(req, ctx))));
			if (may) out = { query: reachOf(target, ep, ctx.customer), keys: outOf(target, ep) };
		}
		seen.set(target.route, out);
		return out;
	};
};

/** The links this call fills (`?populate=`, among what the endpoint offers) — checked before anything is read. */
const linksFor = async (req: any, ctx: Ctx) => {
	if (req.query.populate === undefined || req.query.populate === '') return null;
	const defs = defsByName((await projectDefs()).filter(d => d.active !== false));
	const paths = askedPopulate(ctx.ep.populate ?? defaultPopulate(ctx.def, defs), req.query.populate);
	return paths.length ? { paths, defs } : null;
};

const fillLinks = async (req: any, ctx: Ctx, docs: any[], links: Awaited<ReturnType<typeof linksFor>>, draft: boolean) => {
	if (links) await populateDocs(ctx.def, docs, links.paths, links.defs, accessFor(req, ctx), { draft });
};

/** A drafts model's records also say when they went live (`publishedAt`, null when they aren't). */
const stampKeys = (def: any, keys: string[]) => (isDraftModel(def) && !def.fields.some((f: any) => f.key === 'publishedAt') ? [...keys, 'publishedAt'] : keys);

/** The records this call may reach: the endpoint's rules (reachOf), never archived ones. */
const reach = (ctx: Ctx) => reachOf(ctx.def, ctx.ep, ctx.customer);

/** What goes out: the endpoint's fields, and of those the ones `?fields=` asks for. */
const outFor = (ctx: Ctx, asked?: any) => {
	const allowed = outOf(ctx.def, ctx.ep);
	const picked = listSelect(ctx.def, asked).filter((k: string) => allowed.includes(k));
	return asked && picked.length ? [...new Set(['_id', ...picked])] : allowed;
};
/** A filled-in link without `_model` — how a project's shared collection tells models apart, not the caller's business. */
const bare = (v: any): any => {
	if (Array.isArray(v)) return v.map(bare);
	// A link filled on published values comes as a document (Model.populate on plain data).
	const o = v && typeof v.toObject === 'function' && !(v instanceof mongoose.Types.ObjectId) ? v.toObject() : v;
	return o && typeof o === 'object' && o._id !== undefined && '_model' in o ? (({ _model, ...rest }) => rest)(o) : o;
};
const shapeOut = (doc: any, keys: string[]) => {
	if (!doc) return doc;
	const out: any = {};
	for (const k of keys) if (doc[k] !== undefined) out[k] = bare(doc[k]);
	return out;
};

/** The fields the public API never writes — the business sets them (an order's status, a payment reference). */
const readOnlyOf = (def: any) => new Set<string>(def.publicApi?.readOnlyFields || []);

/**
 * The body, cut down to the fields this endpoint writes (the model's own,
 * never formulas, minus read-only ones). Others are dropped like unknown keys:
 * on create they take their default, on update they keep what they have — so a
 * site can send back a record it read without being refused.
 */
const bodyOf = async (req: any, ctx: Ctx) => {
	const body: any = {};
	// The sign-in model's role is the team's to set (W-26): sign-ups get its default, nobody promotes themselves.
	const locked = new Set(await signInLocked(req.project, ctx.def));
	for (const k of writableOf(ctx.def, ctx.ep)) if (req.body?.[k] !== undefined && !locked.has(k)) body[k] = req.body[k];
	stripFormulaKeys(body, ctx.formulas);
	return body;
};

const invalid = (e: any) => {
	if (e?.name === 'ValidationError') {
		const first: any = Object.values(e.errors || {})[0];
		return new TenancyError(400, first?.message || 'That isn’t valid');
	}
	if (e?.code === 11000) return new TenancyError(400, 'A record with that value already exists');
	if (e?.name === 'CastError') return new TenancyError(400, `${e.path} isn’t valid`);
	return e;
};

/**
 * Linked Relationships for a public-API save (docs/linked-relationships, D12):
 * only the rules marked "Also for website and API saves" start, as the
 * system — a site never gets to change records through rules nobody opted in.
 * Null when there are none. A refusal is a 400 with the rule's message.
 */
const apiLinked = async (req: any, ctx: Ctx, action: 'create' | 'update' | 'delete', before: any, after: any) => {
	const entry = resources(req.app).get(ctx.def.route);
	if (!entry) return null;
	const resolved = await resolveOther(entry);
	if (!linkedRulesOf(resolved.frontendConfig).some(r => r.fromApi)) return null;
	const plan = await linkedForApi(req, resolved, ctx.Model, action, before, after);
	if (plan?.error) throw new TenancyError(400, plan.error.message);
	return plan;
};

/** Whether this model has a rule that runs for public-API saves — everything else skips the extra work. */
const hasApiRules = async (req: any, ctx: Ctx) => {
	const entry = resources(req.app).get(ctx.def.route);
	return !!entry && linkedRulesOf((await resolveOther(entry)).frontendConfig).some(r => r.fromApi);
};

/** Runs a prepared plan after the save; on failure `undo` puts the record back and the error is answered. */
const applyLinked = async (plan: any, saved: any, undo: () => Promise<any>) => {
	if (!plan) return;
	try {
		await plan.apply(saved);
	} catch (e: any) {
		await undo();
		throw new TenancyError(e instanceof LinkedError ? e.status : 500, e?.message || 'A linked record could not be updated');
	}
};

/** The query names a plain `search=` may come with and still go to the store's engine. */
const ENGINE_LIST_KEYS = new Set(['search', 'page', 'limit', 'fields', 'populate', 'apiKey', 'links']);
/** Product ids for a store's Products list searched by words, ranked by the store's engine; null to list as usual. */
const engineRanked = async (req: any, def: any, page: number, limit: number) => {
	const words = String(Array.isArray(req.query.search) ? req.query.search[0] : (req.query.search ?? '')).trim();
	// More than a search page holds (60): listed as before, so paging stays the caller's.
	if (!words || limit > 60 || req.project?.type !== 'ecommerce' || Object.keys(req.query || {}).some(k => !ENGINE_LIST_KEYS.has(k))) return null;
	const store = await storeOf().catch(() => null);
	if (!store || !store.is('product', def.name) || !(await listSearchUsesEngine())) return null;
	const r = await storeSearch(store, { q: words, page, limit });
	return { ids: r.doc.map((d: any) => d._id), total: r.total };
};

const list = async (req: any, ctx: Ctx) => {
	const { def, Model, ep } = ctx;
	// A single type (docs/cms D2) answers with its one record, as an object — 404 until it's made.
	const draft = await draftsAsked(req, ctx);
	const links = await linksFor(req, ctx);
	if (def.kind === 'single') {
		const keys = outFor(ctx, req.query.fields);
		const populate = (await refPopulates(def)).filter((p: any) => keys.includes(p.path));
		const doc: any = await liveFindOne(def, Model, { query: reach(ctx), keys, populate, draft, stamp: true });
		if (!doc) throw new TenancyError(404, 'Not found');
		await fillLinks(req, ctx, [doc], links, draft);
		await withImageDetails(def, [doc]);
		return shapeOut(doc, stampKeys(def, keys));
	}
	const max = ep.list?.maxLimit || 100;
	const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || ep.list?.limit || 20, 1), max);
	const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
	// Callers' own filters, search and sort — unless the endpoint keeps them out.
	const own = ep.list?.callerFilters !== false;
	const and = own ? listFilters(def, req.query) : [];
	const base = reach(ctx);
	const query: any = and.length ? { ...base, $and: [...(base.$and || []), ...and] } : base;
	const keys = outFor(ctx, req.query.fields);
	const populate = (await refPopulates(def)).filter((p: any) => keys.includes(p.path));
	const sort = listSort(def, own && req.query.sort ? req.query.sort : ep.list?.sort);
	// A store's Products searched with plain `search=` (no sort, no other filters) are ranked by the store's search
	// engine once the store has it switched on (docs/search SI-05): typos, Banglish, best matches first. The answer
	// keeps this list's shape.
	const ranked = own ? await engineRanked(req, def, page, limit) : null;
	if (ranked) {
		const found: any[] = ranked.ids.length ? await liveFind(def, Model, { query: { ...base, _id: { $in: ranked.ids } }, keys, sort: { _id: 1 }, skip: 0, limit: ranked.ids.length, populate, draft, stamp: true }) : [];
		const at = new Map(ranked.ids.map((id: any, i: number) => [String(id), i]));
		found.sort((a: any, b: any) => (at.get(String(a._id)) ?? 0) - (at.get(String(b._id)) ?? 0));
		await fillLinks(req, ctx, found, links, draft);
		await withImageDetails(def, found);
		const out = stampKeys(def, keys);
		return { doc: found.map((d: any) => shapeOut(d, out)), total: ranked.total, page, limit, totalPages: Math.ceil(ranked.total / limit) || 1 };
	}
	// A drafts model's published values (docs/cms D5); any other's records as they are.
	const [docs, total]: any[] = await Promise.all([
		liveFind(def, Model, { query, keys, sort, skip: (page - 1) * limit, limit, populate, draft, stamp: true }),
		liveCount(def, Model, query, { draft }),
	]);
	await fillLinks(req, ctx, docs, links, draft);
	await withImageDetails(def, docs);
	const out = stampKeys(def, keys);
	return { doc: docs.map((d: any) => shapeOut(d, out)), total, page, limit, totalPages: Math.ceil(total / limit) || 1 };
};

const getOne = async (req: any, ctx: Ctx) => {
	const draft = await draftsAsked(req, ctx);
	const links = await linksFor(req, ctx);
	const keys = outFor(ctx, req.query.fields);
	const populate = (await refPopulates(ctx.def)).filter((p: any) => keys.includes(p.path));
	const doc = await liveFindOne(ctx.def, ctx.Model, { query: { ...reach(ctx), _id: ctx.id }, keys, populate, draft, stamp: true });
	if (!doc) throw new TenancyError(404, 'Not found');
	await fillLinks(req, ctx, [doc], links, draft);
	await withImageDetails(ctx.def, [doc]);
	return shapeOut(doc, stampKeys(ctx.def, keys));
};

const create = async (req: any, res: any, ctx: Ctx) => {
	// On a model with per-record access, what a site sends in is public: the team sees it (it has no owner among them).
	const doc: any = new ctx.Model({
		...(await bodyOf(req, ctx)),
		...(ctx.customer && { _customer: ctx.customer._id }),
		...(ctx.def.access?.enabled && { privacy: 'public' }),
	});
	// Autofill fields, from the records picked — only with a server key: a visitor can't read other records through a link.
	if (ctx.key) await fillDoc(ctx.Model, ctx.settings, doc, true);
	await applyFormulasLinked(doc, ctx.formulas, ctx.Model);
	// The endpoint's conditions, on the new record (an owner condition makes the customer its owner).
	checkCreate(ctx.ep, doc, ctx.customer);
	let plan: any = null;
	try {
		if (await hasApiRules(req, ctx)) {
			await doc.validate();
			plan = await apiLinked(req, ctx, 'create', null, doc.toObject());
		}
		await doc.save();
	} catch (e) {
		throw invalid(e);
	}
	await applyLinked(plan, doc, () => ctx.Model.collection.deleteOne({ _id: doc._id }));
	res.status(201);
	const label = doc.get?.(displayFieldOf(ctx.def));
	tellTeam(req, {
		route: ctx.def.route,
		permission: `view-${ctx.def.route}`,
		title: `New ${String(ctx.def.name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()} from ${req.project.name}`,
		message: typeof label === 'string' && label.trim() ? label.trim().slice(0, 140) : undefined,
		path: `/${ctx.def.route}/${doc._id}`,
		record: doc._id,
	});
	if (req.project.type === 'website') forwardConversion(req.project, req, 'lead', { ...contactOf(req.body), form: ctx.def.title || ctx.def.name });
	fireWebhooks({ route: ctx.def.route, event: 'create', doc, source: 'api' });
	fireAutomations({ route: ctx.def.route, event: 'create', doc: doc, actor: { name: 'Website' } });
	return shapeOut(doc.toObject(), outOf(ctx.def, ctx.ep));
};

const update = async (req: any, ctx: Ctx) => {
	const doc: any = await ctx.Model.findOne({ ...reach(ctx), _id: ctx.id });
	if (!doc) throw new TenancyError(404, 'Not found');
	const body = await bodyOf(req, ctx);
	// Locked by the record's state (a paid order's status): kept as it is, like a read-only field.
	for (const l of lockedChanges(ctx.settings, doc.toObject(), body)) delete body[l.field];
	const before = doc.toObject();
	const raw = (await hasApiRules(req, ctx)) ? await ctx.Model.collection.findOne({ _id: doc._id }) : null;
	doc.set(body);
	if (ctx.key) await fillDoc(ctx.Model, ctx.settings, doc, false);
	await applyFormulasLinked(doc, ctx.formulas, ctx.Model);
	const changed = doc.isModified();
	let plan: any = null;
	try {
		if (raw) {
			await doc.validate();
			plan = await apiLinked(req, ctx, 'update', before, doc.toObject());
		}
		await doc.save();
	} catch (e) {
		throw invalid(e);
	}
	await applyLinked(plan, doc, () => ctx.Model.collection.replaceOne({ _id: doc._id }, raw as any));
	// Records whose formulas read this one through a link (`tax.amount`).
	if (changed) await recalculateDependents(req.app, ctx.Model, [doc._id], [...Object.keys(body), ...ctx.formulas.map(f => f.key)]);
	if (changed) fireWebhooks({ route: ctx.def.route, event: 'update', doc, source: 'api' });
	if (changed) fireAutomations({ route: ctx.def.route, event: 'update', doc: doc, actor: { name: 'Website' } });
	return shapeOut(doc.toObject(), outOf(ctx.def, ctx.ep));
};

const remove = async (req: any, ctx: Ctx) => {
	let plan: any = null;
	let raw: any = null;
	if (await hasApiRules(req, ctx)) {
		const current = await ctx.Model.findOne({ ...reach(ctx), _id: ctx.id });
		if (!current) throw new TenancyError(404, 'Not found');
		raw = await ctx.Model.collection.findOne({ _id: current._id });
		plan = await apiLinked(req, ctx, 'delete', current.toObject(), null);
	}
	const gone = await ctx.Model.findOneAndDelete({ ...reach(ctx), _id: ctx.id });
	if (!gone) throw new TenancyError(404, 'Not found');
	await applyLinked(plan, gone, () => ctx.Model.collection.insertOne(raw));
	await recalculateDependents(req.app, ctx.Model, [gone._id]);
	fireWebhooks({ route: ctx.def.route, event: 'delete', doc: gone, source: 'api' });
	fireAutomations({ route: ctx.def.route, event: 'delete', doc: gone, actor: { name: 'Website' } });
	return { message: 'Deleted' };
};

router.use(
	handle(async (req, res) => {
		if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method)) throw new TenancyError(404, 'Not found');
		const ctx = await open(req);
		switch (ctx.ep.action) {
			case 'list':
				return list(req, ctx);
			case 'get':
				return getOne(req, ctx);
			case 'create':
				return create(req, res, ctx);
			case 'update':
				return update(req, ctx);
			case 'delete':
				return remove(req, ctx);
			default:
				throw new TenancyError(404, 'Not found');
		}
	})
);

export default router;
