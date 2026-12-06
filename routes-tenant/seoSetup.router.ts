import express from 'express';
import { TenancyError, handle } from '../library/functions/tenancy.function.js';
import { grants } from '../library/functions/tenantPermissions.function.js';
import ModelDefinition from '../library/models/builder/modelDefinition.model.js';
import { compiledModel, syncDynamicModels } from '../library/functions/dynamicModels.function.js';
import { loadSite } from '../library/functions/siteConfig.function.js';
import { testConnection } from '../library/functions/siteConnection.function.js';
import { chooseWay, detectSite, disconnect, startUsing, verifyOwnership } from '../library/functions/seoSetup.function.js';
import { recheckSeoSite } from '../library/functions/seoWatch.function.js';
import {
	CloudflareError,
	TOKEN_TEMPLATE_URL,
	checkCloudflare,
	connectCloudflare,
	previewCloudflare,
	removeCloudflare,
	updateCloudflare,
} from '../library/functions/cloudflare.function.js';
import { TOKEN_URL as VERCEL_TOKEN_URL, VercelError, checkVercel, connectVercel, previewVercel, removeVercel, syncVercel, syncVercelQuietly } from '../library/functions/vercel.function.js';

/**
 * /tenant/api/p/:projectId/seo-setup — Mint SEO's setup wizard (docs/seo-panel SP-05…07). Open before the site is
 * live (the SEO guard lets it through as a setup path).
 *
 *   POST /detect { url }   look at the site: platform, Cloudflare, current SEO, snippet / Worker, sitemap; recommend a
 *                          way; save the address + hostnames on `connection` and in the project's domains
 *   POST /way { mode }     save the picked way (script | cloudflare), step ≥ 3
 *   POST /verify           is the site this project's: a visit from it, the Worker, or the TXT record
 *   POST /start            Start using: owned + connection test without a missing item → status live
 *   POST /disconnect       Disconnect (SP-08): status removed, the Worker passes everything through, setup starts over
 *
 * Connect Cloudflare (docs/site-connect SC-11 = seo-panel SP-12), with a token the owner makes for Mint:
 *   GET  /cloudflare              the token page link with the permissions ticked
 *   POST /cloudflare/preview { token }            the zone and account it opens, the routes, any route on another Worker
 *   POST /cloudflare/connect { token, replace? }  upload the Worker, add the routes, check the site through it
 *   POST /cloudflare/update       push the Worker Mint ships now (same key)
 *   POST /cloudflare/check        routes still Mint's, and the site answering through the Worker
 *   POST /cloudflare/remove       routes and Worker deleted from their account, token forgotten
 */
const router = express.Router({ mergeParams: true });

const mayConnect = (req: any) => {
	if (req.project.type !== 'website') throw new TenancyError(404, 'Only website projects connect a site');
	if (!grants(req.permissions, ['build', 'manage-site'])) throw new TenancyError(403, 'Your role can’t set up the site');
};

router.post(
	'/detect',
	handle(async req => {
		mayConnect(req);
		const out = await detectSite(req.project, req.body?.url);
		if ('error' in out) throw new TenancyError(400, out.error);
		return out;
	})
);

router.post(
	'/way',
	handle(async req => {
		mayConnect(req);
		const out = await chooseWay(req.project, req.body?.mode);
		if ('error' in out) throw new TenancyError(400, out.error);
		return out;
	})
);

router.post(
	'/verify',
	handle(async req => {
		mayConnect(req);
		return verifyOwnership(req.project);
	})
);

const kit = async (route: string) => {
	const def: any = await ModelDefinition.findOne({ route }, { name: 1, route: 1 }).lean();
	return def ? compiledModel(def.name) : null;
};

router.post(
	'/start',
	handle(async req => {
		mayConnect(req);
		const { owned } = await verifyOwnership(req.project);
		await syncDynamicModels({ app: req.app });
		const [doc, pages, seo] = await Promise.all([loadSite(req.project, { req }), kit('pages'), kit('seo')]);
		const test = await testConnection(req.project, doc, { pages: pages || undefined, seo: seo || undefined }, doc?.connection?.siteUrl);
		const out = await startUsing(req.project, test, owned);
		if ('error' in out) throw new TenancyError(409, out.error);
		await syncVercelQuietly(req.project);
		return out;
	})
);

router.post(
	'/disconnect',
	handle(async req => {
		mayConnect(req);
		const out = await disconnect(req.project);
		// On Vercel, Disconnect's pass-through means taking Mint's rules out (they come back on Start using).
		await syncVercelQuietly(req.project);
		return out;
	})
);

// Check now (SP-09): the daily check, run on demand — a fixed site leaves `attention` here.
router.post(
	'/recheck',
	handle(async req => {
		mayConnect(req);
		const out = await recheckSeoSite(req.project);
		if (!out.result) throw new TenancyError(409, 'Set up your site first.');
		return out;
	})
);

/** Cloudflare's own errors carry their status and a plain message (cloudflare.function.ts). */
const cfHandle = (fn: (req: any) => Promise<any>) =>
	handle(async req => {
		mayConnect(req);
		try {
			return await fn(req);
		} catch (e: any) {
			if (e instanceof CloudflareError) throw new TenancyError(e.status, e.message);
			throw e;
		}
	});

router.get('/cloudflare', cfHandle(async () => ({ tokenUrl: TOKEN_TEMPLATE_URL })));

/*
 * Connect Vercel (docs/site-connect SC-18): Mint's routing rules in the owner's own Vercel project, with their token.
 *   GET  /vercel                      the token page link
 *   POST /vercel/preview { token }    the team and project serving the site, what Mint would add
 *   POST /vercel/connect { token }    add the rules (Mint's first, theirs kept), check the site answers with them
 *   POST /vercel/sync                 bring the rules in line with the site's settings now
 *   POST /vercel/check                rules still there, and the site answering with them
 *   POST /vercel/remove               Mint's rules out of their project, token forgotten
 */
const vcHandle = (fn: (req: any) => Promise<any>) =>
	handle(async req => {
		mayConnect(req);
		try {
			return await fn(req);
		} catch (e: any) {
			if (e instanceof VercelError) throw new TenancyError(e.status, e.message);
			throw e;
		}
	});
router.get('/vercel', vcHandle(async () => ({ tokenUrl: VERCEL_TOKEN_URL })));
router.post('/vercel/preview', vcHandle(req => previewVercel(req.project, req.body?.token)));
router.post('/vercel/connect', vcHandle(req => connectVercel(req.project, req.body || {})));
router.post('/vercel/sync', vcHandle(req => syncVercel(req.project, { force: true })));
router.post('/vercel/check', vcHandle(req => checkVercel(req.project)));
router.post('/vercel/remove', vcHandle(req => removeVercel(req.project)));
router.post('/cloudflare/preview', cfHandle(req => previewCloudflare(req.project, req.body?.token)));
router.post('/cloudflare/connect', cfHandle(req => connectCloudflare(req.project, req.body || {})));
router.post('/cloudflare/update', cfHandle(req => updateCloudflare(req.project)));
router.post('/cloudflare/check', cfHandle(req => checkCloudflare(req.project)));
router.post('/cloudflare/remove', cfHandle(req => removeCloudflare(req.project)));

export default router;
