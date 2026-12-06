import crypto from 'node:crypto';
import WebsiteSettings from '../models/tenancy/websiteSettings.model.js';
import { open, seal, last4 } from '../../lib/crypto/secret.js';
import { EDGE_WORKER_CODE, EDGE_WORKER_COMPATIBILITY_DATE, EDGE_WORKER_FILE_VERSION } from '../edge/edgeWorker.code.js';

export { cloudflareOf };
import { ensureProjectKey } from './projectKey.function.js';
import { fetchPage } from './siteCheck.function.js';
import { cloudflareOf, connectionOf, forgetSite, loadSite } from './siteConfig.function.js';

/**
 * Connect Cloudflare (docs/site-connect SC-11, docs/seo-panel SP-12): Mint installs its `mint-edge` Worker into the
 * site owner's OWN Cloudflare account with an API token they make for it, adds the routes for the site's addresses,
 * and can update or remove it later. The Worker's code is never served publicly — it goes from Mint straight into
 * their account (D7, the user 2026-12-06: "our code can not go in public").
 *
 * The token (D8) is sealed at rest and only used here: install, update, remove. The Worker itself never holds it; it
 * reads the site's settings from Mint with the project key. The token needs three permissions:
 *   Account · Workers Scripts · Edit     upload / update / delete the Worker
 *   Zone · Workers Routes · Edit         send the site's addresses through it
 *   Zone · Zone · Read                   find the site's zone (and its account)
 * The zone being in the account the token opens is the ownership proof (D11): nobody gets a token for a zone they
 * don't control. The Worker then answering on the site passes setup's ownership check as before.
 */

const API = () => String(process.env.CLOUDFLARE_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '');
const COMPATIBILITY_DATE = EDGE_WORKER_COMPATIBILITY_DATE;
const MODULE = 'mint-edge.js';

/** Cloudflare's "create token" page with the three permissions ticked and the name filled in. */
export const tokenTemplateUrl = (name: string) =>
	`https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(
		JSON.stringify([
			{ key: 'workers_scripts', type: 'edit' },
			{ key: 'workers_routes', type: 'edit' },
			{ key: 'zone', type: 'read' },
		])
	)}&name=${encodeURIComponent(name)}`;
export const TOKEN_TEMPLATE_URL = tokenTemplateUrl('Mint SEO Worker');

export class CloudflareError extends Error {
	/** `upstream`: Cloudflare's own status (404 for a route or Worker already gone), where there was one. */
	constructor(
		message: string,
		public status = 400,
		public upstream = 0
	) {
		super(message);
	}
}

/** Cloudflare's own words for the common failures, said plainly. */
const explain = (status: number, errors: { code?: number; message?: string }[]) => {
	const codes = errors.map(e => e.code);
	const raw = errors.map(e => e.message).filter(Boolean).join('; ');
	if (status === 401 || codes.includes(9109) || codes.includes(6003) || codes.includes(1000) || codes.includes(6111))
		return 'Cloudflare doesn’t accept this token. Check you copied all of it, and that it isn’t expired or rolled.';
	if (status === 403 || codes.includes(10000) || codes.includes(9106))
		return 'The token is missing a permission. It needs Workers Scripts: Edit, Workers Routes: Edit and Zone: Read — use “Make the token for me”.';
	return raw ? `Cloudflare said: ${raw}` : `Cloudflare answered ${status}.`;
};

type CfInit = { method?: string; body?: any; form?: FormData; query?: Record<string, string> };

/** One Cloudflare API call with the owner's token: the `result`, or a CloudflareError in plain words. */
export const cf = async (token: string, path: string, init: CfInit = {}) => {
	const url = new URL(`${API()}${path}`);
	for (const [k, v] of Object.entries(init.query || {})) url.searchParams.set(k, v);
	const res = await fetch(url, {
		method: init.method || 'GET',
		headers: { authorization: `Bearer ${token}`, ...(init.body !== undefined && { 'content-type': 'application/json' }) },
		body: init.form || (init.body !== undefined ? JSON.stringify(init.body) : undefined),
		signal: AbortSignal.timeout(20000),
	}).catch((e: any) => e as Error);
	if (res instanceof Error) throw new CloudflareError(`Couldn’t reach Cloudflare (${res.name === 'TimeoutError' ? 'it took too long' : res.message}).`, 502);
	const json: any = await res.json().catch(() => ({}));
	if (!res.ok || json.success === false) throw new CloudflareError(explain(res.status, json.errors || []), res.status === 401 || res.status === 403 ? 400 : 502, res.status);
	return json.result;
};

export const hostOf = (h: string) => String(h || '').toLowerCase().split(':')[0].replace(/\.$/, '');

/** The zone that holds the host (the host itself, then each parent), with its account — or null. */
export const findZone = async (token: string, host: string) => {
	const parts = hostOf(host).split('.');
	for (let i = 0; i <= parts.length - 2; i++) {
		const name = parts.slice(i).join('.');
		const zones: any[] = await cf(token, '/zones', { query: { name, per_page: '5' } });
		const zone = (zones || []).find(z => z.name === name);
		if (zone) return zone;
	}
	return null;
};

/** The site's addresses that belong in the zone, each as a route pattern (`acme.com/*`, `www.acme.com/*`). */
export const patternsFor = (hostnames: string[], zone: string) =>
	[...new Set(hostnames.map(hostOf).filter(h => h === zone || h.endsWith(`.${zone}`)))].map(h => `${h}/*`);

/** One Worker per project, so two sites in one account never share settings. */
export const scriptName = (project: any) => `mint-edge-${String(project._id).slice(-8)}`;

const loadConnection = async (project: any) => {
	await loadSite(project);
	const doc: any = await WebsiteSettings.findOne({}, { connection: 1 }).lean();
	return { doc, c: connectionOf(doc), raw: doc?.connection || {} };
};

/** Uploads (or replaces) the Worker with this project's key, and keeps it off workers.dev. */
const uploadWorker = async (token: string, accountId: string, script: string, key: string, bypassSecret: string) => {
	const form = new FormData();
	form.append(
		'metadata',
		new Blob(
			[
				JSON.stringify({
					main_module: MODULE,
					compatibility_date: COMPATIBILITY_DATE,
					bindings: [
						{ type: 'secret_text', name: 'MINT_KEY', text: key },
						{ type: 'secret_text', name: 'BYPASS_SECRET', text: bypassSecret },
						...(process.env.EDGE_MINT_API ? [{ type: 'plain_text', name: 'MINT_API', text: process.env.EDGE_MINT_API }] : []),
					],
					tags: ['mint'],
				}),
			],
			{ type: 'application/json' }
		)
	);
	form.append(MODULE, new Blob([EDGE_WORKER_CODE], { type: 'application/javascript+module' }), MODULE);
	await cf(token, `/accounts/${accountId}/workers/scripts/${script}`, { method: 'PUT', form });
	// The Worker only belongs on the site's own addresses, not on a *.workers.dev one.
	await cf(token, `/accounts/${accountId}/workers/scripts/${script}/subdomain`, { method: 'POST', body: { enabled: false } }).catch(() => null);
};

/**
 * Step one of connecting: the token works, it opens the site's zone, and what we'd do there. Nothing is changed in
 * their account yet. Also says if a route for the site already points at a Worker that isn't Mint's.
 */
export const previewCloudflare = async (project: any, token: unknown) => {
	if (typeof token !== 'string' || token.trim().length < 20) throw new CloudflareError('Paste the API token Cloudflare showed you.');
	const { c } = await loadConnection(project);
	if (!c.hostnames.length) throw new CloudflareError('Add your site’s address first (step 1).');
	const zone = await findZone(token.trim(), c.hostnames[0]);
	if (!zone)
		throw new CloudflareError(
			`This token can’t see ${hostOf(c.hostnames[0])} in Cloudflare. Add the site to the Cloudflare account first, and give the token that zone (Zone Resources → Include → Specific zone, or All zones).`
		);
	const patterns = patternsFor(c.hostnames, zone.name);
	const routes: any[] = (await cf(token.trim(), `/zones/${zone.id}/workers/routes`)) || [];
	const script = scriptName(project);
	const taken = routes.filter(r => patterns.includes(r.pattern) && r.script && r.script !== script).map(r => ({ pattern: r.pattern, script: r.script }));
	return {
		zone: zone.name,
		zoneActive: zone.status === 'active',
		account: zone.account?.name || '',
		script,
		routes: patterns,
		taken,
	};
};

/** A route off Mint's Worker: back to the owner's own Worker it had before, else deleted. */
export const giveBack = (token: string, zoneId: string, r: { id: string; pattern: string; replaced?: string }) =>
	r.replaced
		? cf(token, `/zones/${zoneId}/workers/routes/${r.id}`, { method: 'PUT', body: { pattern: r.pattern, script: r.replaced } })
		: cf(token, `/zones/${zoneId}/workers/routes/${r.id}`, { method: 'DELETE' });

/**
 * Waits (up to ~25 s) for the site to answer through the Worker. `version` is the Worker's `x-mint-edge` header ('' while
 * the site still answers without it); `status` is the last answer's, so a Worker that crashes (Cloudflare's own error
 * page, no header) still shows as a 5xx.
 */
const throughWorker = async (siteUrl: string, tries = 8) => {
	let last = { version: '', status: 0 };
	for (let i = 0; i < tries; i++) {
		const sep = siteUrl.includes('?') ? '&' : '?';
		const page = await fetchPage(`${siteUrl}${sep}mint-check=${Date.now()}`);
		if (typeof page !== 'string') {
			last = { version: String(page.headers['x-mint-edge'] || '').split(';')[0].trim(), status: page.status };
			if (last.version) return last;
		}
		if (i < tries - 1) await new Promise(r => setTimeout(r, Number(process.env.CLOUDFLARE_CHECK_WAIT_MS || 3000)));
	}
	return last;
};

/**
 * Installs the Worker and sends the site through it:
 *   1. find the zone (and account) with the token          4. add / repoint the routes (fail open)
 *   2. look at the site as it is now (status before)       5. check the site answers through the Worker, same status
 *   3. upload the Worker with the project key + a secret   6. save the connection (token sealed)
 * A route already on another Worker is only replaced when `replace` says so. If the site answers worse through the
 * Worker (an error where it used to work), the routes come off again and nothing else changes for the site.
 */
export const connectCloudflare = async (project: any, body: { token?: unknown; replace?: unknown }) => {
	const token = typeof body.token === 'string' ? body.token.trim() : '';
	const preview = await previewCloudflare(project, token);
	if (preview.taken.length && body.replace !== true)
		throw new CloudflareError(
			`${preview.taken.map(t => t.pattern).join(' and ')} already ${preview.taken.length > 1 ? 'go' : 'goes'} through another Worker (${preview.taken
				.map(t => t.script)
				.join(', ')}). A page runs one Worker — choose “Replace it” to send it through Mint’s instead.`,
			409
		);
	const { c, raw } = await loadConnection(project);
	const zone = await findZone(token, c.hostnames[0]);
	const accountId = zone.account?.id;
	if (!accountId) throw new CloudflareError('Cloudflare didn’t say which account the zone is in. Try again in a minute.', 502);

	const before = c.siteUrl ? await fetchPage(c.siteUrl) : 'no address';
	const beforeStatus = typeof before === 'string' ? 0 : before.status;

	const key = await ensureProjectKey(project);
	const bypassSecret = raw.cloudflare?.bypass ? open(raw.cloudflare.bypass) : crypto.randomBytes(18).toString('base64url');
	await uploadWorker(token, accountId, preview.script, key, bypassSecret);

	const existing: any[] = (await cf(token, `/zones/${zone.id}/workers/routes`)) || [];
	// `replaced`: the owner's own Worker that had the route before, handed it back on rollback and on Remove.
	const prev: any[] = raw.cloudflare?.routes || [];
	const routes: { id: string; pattern: string; replaced?: string }[] = [];
	for (const pattern of preview.routes) {
		const had = existing.find(r => r.pattern === pattern);
		const body = { pattern, script: preview.script, request_limit_fail_open: true };
		const out = had ? await cf(token, `/zones/${zone.id}/workers/routes/${had.id}`, { method: 'PUT', body }) : await cf(token, `/zones/${zone.id}/workers/routes`, { method: 'POST', body });
		const replaced = had?.script && had.script !== preview.script ? had.script : prev.find(r => r.pattern === pattern)?.replaced;
		routes.push({ id: out?.id || had?.id, pattern, ...(replaced && { replaced }) });
	}

	const at = new Date();
	let check: { ok: boolean; message: string; at: Date };
	const after = c.siteUrl ? await throughWorker(c.siteUrl) : { version: '', status: 0 };
	if (beforeStatus && beforeStatus < 500 && after.status >= 500) {
		for (const r of routes) await giveBack(token, zone.id, r).catch(() => null);
		throw new CloudflareError(
			`Your site answered ${after.status} through the Worker (it answers ${beforeStatus} without it), so Mint took the routes off again. Your site is as it was. Check SSL is Full (strict) in Cloudflare, then try again.`,
			409
		);
	}
	const seen = after.version ? after : null;
	check = seen
		? { ok: true, message: `Your site answers through Mint’s Worker (${seen.version}).`, at }
		: zone.status !== 'active'
		? { ok: false, message: 'Installed. Your nameservers aren’t on Cloudflare yet, so visitors don’t reach the Worker — it starts when Cloudflare says the site is active.', at }
		: { ok: false, message: 'Installed. Cloudflare can take a minute to start the routes — press Check in a moment.', at };

	const cloudflare = {
		accountId,
		accountName: zone.account?.name || '',
		zoneId: zone.id,
		zone: zone.name,
		script: preview.script,
		routes,
		version: EDGE_WORKER_FILE_VERSION,
		token: seal(token),
		tokenLast4: last4(token),
		bypass: seal(bypassSecret),
		installedAt: raw.cloudflare?.installedAt || at,
		updatedAt: at,
		lastCheck: check,
	};
	const connection = { ...raw, mode: 'cloudflare', cloudflare, step: Math.max(c.step, 3), ...(seen && { edgeSeenAt: at, edgeVersion: seen.version }) };
	await WebsiteSettings.updateOne({}, { $set: { connection, 'edge.bypass': false } });
	forgetSite(project);
	return { cloudflare: cloudflareOf(cloudflare), check, connection: connectionOf({ connection }) };
};

/** The stored token and Worker, or a plain error when this site wasn't connected through Cloudflare. */
const stored = async (project: any) => {
	const { c, raw } = await loadConnection(project);
	const s = raw.cloudflare;
	if (!s?.script || !s?.token) throw new CloudflareError('This site isn’t connected to Cloudflare through Mint.', 404);
	let token = '';
	try {
		token = open(s.token);
	} catch {
		throw new CloudflareError('Mint can’t read the saved Cloudflare token any more. Connect Cloudflare again with a new token.', 409);
	}
	return { c, raw, s, token };
};

/** Pushes the Worker Mint ships now to this site (D10), with the same key and secret. */
export const updateCloudflare = async (project: any) => {
	const { raw, s, token } = await stored(project);
	const key = await ensureProjectKey(project);
	await uploadWorker(token, s.accountId, s.script, key, open(s.bypass));
	const at = new Date();
	const cloudflare = { ...s, version: EDGE_WORKER_FILE_VERSION, updatedAt: at };
	await WebsiteSettings.updateOne({}, { $set: { 'connection.cloudflare': cloudflare } });
	forgetSite(project);
	return { cloudflare: cloudflareOf(cloudflare), connection: connectionOf({ connection: { ...raw, cloudflare } }) };
};

/** Is the Worker there and the site answering through it — Cloudflare's side and the live site's. */
export const checkCloudflare = async (project: any) => {
	const { c, raw, s, token } = await stored(project);
	const at = new Date();
	let check: { ok: boolean; message: string; at: Date };
	const routes: any[] = await cf(token, `/zones/${s.zoneId}/workers/routes`).catch((e: any) => {
		throw e instanceof CloudflareError ? new CloudflareError(`${e.message} (checking the routes)`, e.status) : e;
	});
	const missing = (s.routes || []).filter((r: any) => !(routes || []).some(x => x.pattern === r.pattern && x.script === s.script));
	if (missing.length) check = { ok: false, message: `${missing.map((r: any) => r.pattern).join(' and ')} no longer go${missing.length > 1 ? '' : 'es'} through Mint’s Worker. Connect again to put the route back.`, at };
	else {
		const seen = c.siteUrl ? await throughWorker(c.siteUrl, 2) : null;
		check = seen?.version ? { ok: true, message: `Your site answers through Mint’s Worker (${seen.version}).`, at } : { ok: false, message: 'The routes are in place, but your site didn’t answer through the Worker yet. Is the site proxied (orange cloud) and the zone active?', at };
	}
	await WebsiteSettings.updateOne({}, { $set: { 'connection.cloudflare.lastCheck': check } });
	forgetSite(project);
	return { cloudflare: cloudflareOf({ ...s, lastCheck: check }), check, connection: connectionOf({ connection: { ...raw, cloudflare: { ...s, lastCheck: check } } }) };
};

/**
 * Takes the Worker off the site: its routes are deleted (or handed back to the owner's own Worker that had them), the
 * script is deleted from their account, and the token is forgotten (D8). The site goes straight to its own server again. A token that no longer works still lets Mint forget its side, with a
 * note to delete the Worker in Cloudflare by hand.
 */
export const removeCloudflare = async (project: any) => {
	const { raw, s } = await loadConnection(project).then(x => ({ ...x, s: x.raw.cloudflare }));
	if (!s?.script) throw new CloudflareError('This site isn’t connected to Cloudflare through Mint.', 404);
	let note = '';
	try {
		const token = open(s.token);
		for (const r of s.routes || []) await giveBack(token, s.zoneId, r).catch((e: any) => (e.upstream === 404 ? null : Promise.reject(e)));
		await cf(token, `/accounts/${s.accountId}/workers/scripts/${s.script}`, { method: 'DELETE', query: { force: 'true' } }).catch((e: any) => (e.upstream === 404 ? null : Promise.reject(e)));
	} catch (e: any) {
		note = `Mint couldn’t reach your Cloudflare account (${e.message}). Delete the Worker “${s.script}” and its routes there by hand.`;
	}
	const rest = { ...raw };
	delete rest.cloudflare;
	await WebsiteSettings.updateOne({}, { $unset: { 'connection.cloudflare': '' } });
	forgetSite(project);
	return { removed: !note, note, connection: connectionOf({ connection: rest }) };
};
