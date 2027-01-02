import express from 'express';
import publicApiRouter from './public.router.js';
import { WIDGET_JS } from './widget.js';
import { TRACK_JS } from './track.js';
import { CHAT_JS } from './chat.js';
import crypto from 'crypto';
import { MINT_JS } from './mint.js';
import { LOGIN_WIDGET_JS } from './widgets/login.js';
import { CART_WIDGET_JS } from './widgets/cart.js';
import { CHECKOUT_WIDGET_JS } from './widgets/checkout.js';
import { ORDERS_WIDGET_JS } from './widgets/orders.js';
import { SEARCH_WIDGET_JS } from './widgets/search.js';
import { SIGNUP_WIDGET_JS } from './widgets/signup.js';
import { joinWaitlist } from '../controllers/waitlist/joinWaitlist.controller.js';
import { rateLimit } from '../library/functions/rateLimit.function.js';
import { countryByCode, countryPicture, listCountries } from '../library/functions/countries.function.js';
import { listHadesCountries } from '../library/functions/hadesCountries.function.js';
import { hadesWebhook, payConfig } from '../library/functions/hadesPay/billing.js';
import { SignatureError, isGateway, isMode } from '../library/functions/hadesPay/types.js';
import { publicHadesPlans } from '../library/functions/hadesPricing.function.js';
import { apiOrigin } from '../library/controllers/mcp/website.tools.js';
import TenantProject from '../library/models/tenancy/tenantProject.model.js';
import { bySlug } from '../library/functions/spaces.function.js';
import { bkashReturn, sslcommerzIpn, sslcommerzReturn, stripeWebhook } from '../library/functions/payments.function.js';
import { courierWebhook } from '../library/functions/commerce/courierWebhooks.js';
import { resolveHost } from '../library/siteBuilder/render.js';
import { projectByKey } from '../library/functions/projectKey.function.js';
import { resetPage } from './resetPage.js';
import smsLinksRouter from './smsLinks.js';
import emailArtRouter from './emailArt.js';
import smsHooksRouter from './smsHooks.js';
import metaRouter from './meta.js';
import whatsappRouter from './whatsapp.js';

/**
 * /public — what a tenant project's own site or app talks to
 * (docs/multi-tenancy WO-11): its public API and the customer login widget.
 * Also the marketing website's waitlist form (POST /waitlist), and the
 * countries list (docs/widgets W-02) for sign-up and for widgets.
 * No admin or tenant token; CORS is open (app-wide cors()).
 */
const router = express.Router();

// Loaded from tenants' own sites: helmet's default same-origin resource policy
// would stop a browser running widget.js there.
router.use((_req, res, next) => {
	res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
	next();
});

// The Hades website's pricing page: the plans the super admin offers (Hades → Plans & fees).
router.get('/hades-plans', async (_req, res) => {
	try {
		res.setHeader('Cache-Control', 'public, max-age=60');
		return res.status(200).json({ plans: await publicHadesPlans() });
	} catch (e: any) {
		console.error('hades plans:', e?.message);
		return res.status(500).json({ message: 'Something went wrong. Try again.' });
	}
});

router.get('/widget.js', (_req, res) => {
	res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
	res.setHeader('Cache-Control', 'public, max-age=300');
	res.send(WIDGET_JS);
});

/* Site widgets (docs/widgets W-03): the runtime, and each widget's script. */
// One script draws both checkout and the thank-you page.
const WIDGET_SCRIPTS: Record<string, string> = { login: LOGIN_WIDGET_JS, cart: CART_WIDGET_JS, checkout: CHECKOUT_WIDGET_JS, thanks: CHECKOUT_WIDGET_JS, orders: ORDERS_WIDGET_JS, search: SEARCH_WIDGET_JS, signup: SIGNUP_WIDGET_JS };
// Changes whenever any of the scripts does, so widget files can be cached hard.
const WIDGETS_VERSION = crypto
	.createHash('sha256')
	.update(MINT_JS + [...new Set(Object.values(WIDGET_SCRIPTS))].join(''))
	.digest('hex')
	.slice(0, 10);
const MINT_SERVED = MINT_JS.replace('__VERSION__', WIDGETS_VERSION);

router.get('/mint.js', (_req, res) => {
	res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
	res.setHeader('Cache-Control', 'public, max-age=300');
	res.send(MINT_SERVED);
});

router.get('/widgets/:name.js', (req, res) => {
	const js = Object.prototype.hasOwnProperty.call(WIDGET_SCRIPTS, req.params.name) ? WIDGET_SCRIPTS[req.params.name] : null;
	if (!js) return res.status(404).json({ message: 'No such widget' });
	res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
	// Asked for with ?v=<version>: a new version is a new address.
	res.setHeader('Cache-Control', req.query.v === WIDGETS_VERSION ? 'public, max-age=86400' : 'public, max-age=300');
	res.send(js);
});

// The website chat bubble (docs/chatbot CB-08).
router.get('/chat.js', (_req, res) => {
	res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
	res.setHeader('Cache-Control', 'public, max-age=300');
	res.send(CHAT_JS);
});

router.get('/track.js', (_req, res) => {
	res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
	res.setHeader('Cache-Control', 'public, max-age=300');
	res.send(TRACK_JS);
});

/*
 * Mint's Workers (mint-edge, docs/site-connect SC-11; mint-chat, docs/chatbot CB-13) are not served here: Mint uploads
 * them into the owner's Cloudflare account with their token, so their code never goes public.
 */

/*
 * MINT's own "choose a new password" page (docs/widgets W-25) — where a
 * customer's reset link leads when the page they asked from isn't on one of
 * the project's own domains. The token is in the #fragment; the page posts it
 * to /public/api/auth/reset with the project key.
 */
const pageText = (v: any) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
router.get('/reset-password', async (req, res) => {
	try {
		const key = String(req.query.apiKey || '');
		const project: any = await projectByKey(key);
		if (!project || project.isActive === false) return res.status(404).send('Not found');
		const nonce = crypto.randomBytes(16).toString('base64');
		res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
		res.setHeader('Referrer-Policy', 'no-referrer');
		res.setHeader('Cache-Control', 'no-store');
		res.type('html').send(resetPage(pageText(project.name), JSON.stringify(`/public/api/auth/reset?apiKey=${encodeURIComponent(key)}`), nonce));
	} catch {
		res.status(500).send('Something went wrong');
	}
});

// The marketing website's "Join the waitlist" (mint-webpage).
router.post('/waitlist', rateLimit({ name: 'waitlist', windowMs: 15 * 60 * 1000, max: 10 }), joinWaitlist);

/* Countries (docs/widgets W-02): the list, one, and each one's flag and map. */
const withPictures = (req: any, c: any) => ({
	...c,
	flagUrl: `${apiOrigin(req)}/public/countries/${c.code.toLowerCase()}/flag.svg`,
	mapUrl: `${apiOrigin(req)}/public/countries/${c.code.toLowerCase()}/map.svg`,
});

router.get('/countries', async (req, res) => {
	try {
		res.setHeader('Cache-Control', 'public, max-age=300');
		res.json({ doc: (await listCountries()).map(c => withPictures(req, c)) });
	} catch {
		res.status(500).json({ message: 'Could not load the countries' });
	}
});

// Every country, with flag and dialling code, for Hades's sign-up (docs/hades-panel HD-30).
router.get('/hades-countries', async (_req, res) => {
	try {
		res.setHeader('Cache-Control', 'public, max-age=300');
		res.json({ doc: await listHadesCountries() });
	} catch {
		res.status(500).json({ message: 'Could not load the countries' });
	}
});

router.get('/countries/:code/:picture(flag|map).svg', async (req, res) => {
	try {
		const svg = /^[a-z]{2}$/i.test(req.params.code) ? await countryPicture(req.params.code, req.params.picture as 'flag' | 'map') : null;
		if (!svg) return res.status(404).json({ message: 'No such picture' });
		res.setHeader('Content-Type', 'image/svg+xml');
		res.setHeader('Cache-Control', 'public, max-age=86400');
		// An SVG opened on its own runs no script of ours or anyone's.
		res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
		res.send(svg);
	} catch {
		res.status(500).json({ message: 'Could not load the picture' });
	}
});

router.get('/countries/:code', async (req, res) => {
	await listCountries();
	const c = countryByCode(req.params.code);
	if (!c) return res.status(404).json({ message: 'No such country' });
	res.setHeader('Cache-Control', 'public, max-age=300');
	res.json(withPictures(req, c));
});

/*
 * Payment providers' webhooks (docs/widgets W-06): only these can mark an
 * order paid. The signature is checked against the project's own signing
 * secret on the raw body (server.ts keeps it for /public/payments/).
 */
router.post('/payments/stripe/:project', async (req: any, res) => {
	try {
		const slug = String(req.params.project || '').toLowerCase();
		// An address it had before (docs/spaces SP-07) too: the webhook at Stripe still names it.
		const project: any = /^[a-z0-9-]{1,120}$/.test(slug) ? await TenantProject.findOne(bySlug(slug)).lean() : null;
		if (!project || project.isActive === false) return res.status(404).json({ message: 'Not found' });
		res.json(await stripeWebhook(req.app, project, req.rawBody, String(req.headers['stripe-signature'] || '')));
	} catch (e: any) {
		const status = e?.status || 500;
		if (status === 500) console.error('stripe webhook:', e);
		// A 5xx makes Stripe try again later; a 400 (bad signature) doesn't.
		res.status(status).json({ message: status === 500 ? 'Something went wrong' : e.message });
	}
});

/*
 * Hades's own sales (docs/hades-panel HD-24): Polar and Paddle calling about a payment, a refund or a subscription.
 * One address per gateway and account (sandbox / live), each with its own secret, checked on the raw body.
 */
router.post('/payments/hades/:gateway/:mode', async (req: any, res) => {
	const { gateway, mode } = req.params;
	if (!isGateway(gateway) || !isMode(mode)) return res.status(404).json({ message: 'Not found' });
	try {
		return res.json(await hadesWebhook(gateway, mode, req.headers, req.rawBody));
	} catch (e: any) {
		if (e instanceof SignatureError) return res.status(403).json({ message: 'Bad signature' });
		console.error(`hades ${gateway} webhook:`, e);
		// A 5xx so the gateway tries again; settling twice is safe.
		return res.status(500).json({ message: 'Something went wrong' });
	}
});

// What the Hades panel's /pay/<mode> page opens Paddle's checkout with: a token Paddle makes to be public.
router.get('/hades-pay/:mode', async (req, res) => {
	if (!isMode(req.params.mode)) return res.status(404).json({ message: 'Not found' });
	try {
		const config = await payConfig(req.params.mode, String(req.query.txn || ''));
		res.setHeader('Cache-Control', 'no-store');
		return config ? res.json(config) : res.status(404).json({ message: 'Payments aren’t open here.' });
	} catch (e: any) {
		console.error('hades pay page:', e?.message);
		return res.status(500).json({ message: 'Something went wrong. Try again.' });
	}
});

/*
 * Couriers' webhooks (docs/couriers CR-06): a store's own courier account
 * telling it about its parcels — checked the courier's way against that
 * connection's secret, stored once, answered at once, applied after.
 */
router.post('/couriers/:provider/:connection', async (req: any, res) => {
	try {
		const out = await courierWebhook(String(req.params.provider), String(req.params.connection), req);
		for (const [k, v] of Object.entries(out.headers || {})) res.setHeader(k, v);
		res.status(out.status).json(out.body);
	} catch (e: any) {
		console.error('courier webhook:', e?.message);
		// Nothing stored: a 5xx so the courier tries again.
		res.status(500).json({ message: 'Something went wrong' });
	}
});

/*
 * SSLCommerz and bKash (docs/widgets W-07b) send the buyer back to MINT, and
 * SSLCommerz also calls an IPN address. Nothing they carry is believed: the
 * server asks the provider with the project's own keys, then sends the buyer
 * on to the site's thank-you page (or the cart).
 */
const projectBySlug = async (raw: any) => {
	const slug = String(raw || '').toLowerCase();
	const project: any = /^[a-z0-9-]{1,120}$/.test(slug) ? await TenantProject.findOne(bySlug(slug)).lean() : null;
	return project && project.isActive !== false ? project : null;
};
const formBody = express.urlencoded({ extended: false, limit: '100kb' });
const goOn = (res: any, to: string | null) =>
	to ? res.redirect(303, to) : res.status(404).type('text/plain').send('This payment isn’t known here. Go back to the shop and check your order.');

router.all('/payments/sslcommerz/:project/return/:ref/:to', formBody, async (req: any, res) => {
	try {
		const project = await projectBySlug(req.params.project);
		if (!project) return goOn(res, null);
		const to = String(req.params.to || '');
		goOn(
			res,
			await sslcommerzReturn(req.app, project, {
				ref: String(req.params.ref || ''),
				to: ['success', 'fail', 'cancel'].includes(to) ? to : 'success',
				valId: String(req.body?.val_id || ''),
			})
		);
	} catch (e: any) {
		console.error('sslcommerz return:', e);
		res.status(500).type('text/plain').send('Something went wrong — check your order on the shop before paying again.');
	}
});

router.post('/payments/sslcommerz/:project/ipn', formBody, async (req: any, res) => {
	try {
		const project = await projectBySlug(req.params.project);
		if (!project) return res.status(404).json({ message: 'Not found' });
		res.json(await sslcommerzIpn(req.app, project, req.body || {}));
	} catch (e: any) {
		console.error('sslcommerz ipn:', e);
		// A 5xx makes SSLCommerz try again later.
		res.status(500).json({ message: 'Something went wrong' });
	}
});

router.get('/payments/bkash/:project/return/:ref', async (req: any, res) => {
	try {
		const project = await projectBySlug(req.params.project);
		if (!project) return goOn(res, null);
		goOn(res, await bkashReturn(req.app, project, { ref: String(req.params.ref || ''), paymentID: String(req.query.paymentID || ''), status: String(req.query.status || '') }));
	} catch (e: any) {
		console.error('bkash return:', e);
		res.status(500).type('text/plain').send('Something went wrong — check your order on the shop before paying again.');
	}
});

/*
 * Which builder site a host is (docs/site-builder D1): the renderer asks this
 * for every new host it sees (and caches the answer for a minute).
 *   GET /sites/resolve?host=acme.example.com → { slug, projectId } | 404
 */
router.get('/sites/resolve', async (req, res) => {
	try {
		const site = await resolveHost(req.query.host);
		if (!site) return res.status(404).json({ error: 'not-found' });
		res.setHeader('Cache-Control', 'public, max-age=60');
		res.json(site);
	} catch (e: any) {
		console.error('sites resolve:', e?.message);
		res.status(500).json({ error: 'resolve-failed' });
	}
});

// A project's public API (docs/api-builder D14): /public/api/<route>?apiKey=<project key>.
// A project's Meta webhook: its Facebook Page's and Instagram's messages for the chatbot (docs/chatbot).
router.use('/meta', metaRouter);
router.use('/whatsapp', whatsappRouter);

// Marketing SMS links: stop pages and counted clicks, reached as mintapp.site/l/<code> (docs/marketing/EMAIL_SMS.md E7).
router.use('/l', smsLinksRouter);
// The social icons and countdowns in marketing emails (docs/marketing/EMAIL_SMS.md §23).
router.use('/email', emailArtRouter);
// What SMS gateways call back: delivery reports and answers like STOP (docs/marketing/EMAIL_SMS.md §21).
router.use('/sms', smsHooksRouter);
router.use('/api', publicApiRouter);

export default router;
