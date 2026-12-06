import ChatbotSettings from '../models/tenancy/chatbotSettings.model.js';
import { open, seal, last4 } from '../../lib/crypto/secret.js';
import { CHAT_WORKER_CODE, CHAT_WORKER_COMPATIBILITY_DATE, CHAT_WORKER_FILE_VERSION } from '../edge/chatWorker.code.js';
import { CloudflareError, cf, findZone, giveBack, hostOf, patternsFor, tokenTemplateUrl } from './cloudflare.function.js';
import { ensureProjectKey } from './projectKey.function.js';
import { fetchPage } from './siteCheck.function.js';

/**
 * Connect Cloudflare for the chat (docs/chatbot CB-13): Mint installs its `mint-chat` Worker into the site owner's OWN
 * Cloudflare account with an API token they make for it, sends the site's addresses through it, and can update or
 * remove it later. Like mint-edge (cloudflare.function.ts, SC-11) the Worker's code is never served publicly — it goes
 * from Mint straight into their account (the user 2026-12-06: "our code can not go in public").
 *
 * The token is sealed at rest in ChatbotSettings.cloudflare (never read back to the panel) and only used here. The
 * Worker holds the project key, nothing else. A page runs one Worker: an address already on Mint's SEO Worker stays
 * there (the one-line script adds the chat to such a site), and one on the owner's own Worker is only taken over when
 * they choose "Replace it" — and handed back on Remove.
 */

const MODULE = 'mint-chat.js';
export const CHAT_TOKEN_URL = tokenTemplateUrl('Mint Chat Worker');

/** One Worker per project, so two sites in one account never share a key. */
export const chatScriptName = (project: any) => `mint-chat-${String(project._id).slice(-8)}`;

const bare = (h: string) => hostOf(h).replace(/^www\./, '');
const domainsOf = (project: any): string[] =>
	(project.domains || []).map((d: string) => bare(String(d).replace(/^https?:\/\//i, '').replace(/[/?#].*$/, ''))).filter(Boolean);

/**
 * The site the owner names (`www.acme.com`, `https://acme.com/`) as its bare host. It must be one of the project's
 * domains when the project lists any, or Mint's domain check would turn the chat away on that site.
 */
const siteOf = (project: any, address: unknown) => {
	const domains = domainsOf(project);
	const raw = typeof address === 'string' && address.trim() ? address.trim() : domains[0] || '';
	const host = bare(raw.replace(/^https?:\/\//i, '').replace(/[/?#].*$/, ''));
	if (!host || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) throw new CloudflareError('Type your site’s address, like www.example.com.');
	if (domains.length && !domains.some(d => host === d || host.endsWith(`.${d}`)))
		throw new CloudflareError(`${host} isn’t one of this project’s domains, so the chat wouldn’t answer there. Add it in Site setup → Domains first.`);
	return host;
};

/** The settings with the stored Worker (and its sealed token), or a plain error before the chatbot has settings. */
const loadSettings = async () => {
	const doc: any = await ChatbotSettings.findOne({}).select('+cloudflare').lean();
	if (!doc) throw new CloudflareError('Save the chatbot’s settings first (Settings tab).', 409);
	return doc;
};

/** What the panel may see of the stored Worker: never the token. */
export const chatCloudflareOf = (s: any) =>
	s?.script
		? {
				account: s.accountName || '',
				zone: s.zone || '',
				site: s.site || '',
				script: s.script,
				routes: (s.routes || []).map((r: any) => r.pattern),
				version: s.version || '',
				latest: CHAT_WORKER_FILE_VERSION,
				updateAvailable: !!s.version && s.version !== CHAT_WORKER_FILE_VERSION,
				tokenEnds: s.tokenLast4 || '',
				installedAt: s.installedAt || null,
				updatedAt: s.updatedAt || null,
				lastCheck: s.lastCheck || null,
		  }
		: null;

/** For the Install tab: the token link, the address to start from, and the Worker if Mint installed one. */
export const chatCloudflareState = async (project: any) => {
	const doc: any = await ChatbotSettings.findOne({}).select('+cloudflare').lean();
	return { tokenUrl: CHAT_TOKEN_URL, domains: domainsOf(project), cloudflare: chatCloudflareOf(doc?.cloudflare) };
};

/** Uploads (or replaces) the Worker with this project's key, and keeps it off workers.dev. */
const uploadWorker = async (token: string, accountId: string, script: string, key: string) => {
	const form = new FormData();
	const metadata = {
		main_module: MODULE,
		compatibility_date: CHAT_WORKER_COMPATIBILITY_DATE,
		bindings: [
			{ type: 'secret_text', name: 'MINT_KEY', text: key },
			...(process.env.EDGE_MINT_API ? [{ type: 'plain_text', name: 'MINT_API', text: process.env.EDGE_MINT_API }] : []),
		],
		tags: ['mint'],
	};
	form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
	form.append(MODULE, new Blob([CHAT_WORKER_CODE], { type: 'application/javascript+module' }), MODULE);
	await cf(token, `/accounts/${accountId}/workers/scripts/${script}`, { method: 'PUT', form });
	await cf(token, `/accounts/${accountId}/workers/scripts/${script}/subdomain`, { method: 'POST', body: { enabled: false } }).catch(() => null);
};

/**
 * Waits for the site to answer through the Worker: its `/_mint-chat/ping` carries `x-mint-chat: <version>`.
 * CHAT_CHECK_ORIGIN (tests only) asks a stand-in site instead, as a real domain can't point at this machine.
 */
const throughWorker = async (host: string, tries = 8) => {
	const origin = String(process.env.CHAT_CHECK_ORIGIN || `https://${host}`).replace(/\/+$/, '');
	for (let i = 0; i < tries; i++) {
		const page = await fetchPage(`${origin}/_mint-chat/ping?mint-check=${Date.now()}`);
		const version = typeof page === 'string' ? '' : String(page.headers['x-mint-chat'] || '').trim();
		if (version) return version;
		if (i < tries - 1) await new Promise(r => setTimeout(r, Number(process.env.CLOUDFLARE_CHECK_WAIT_MS || 3000)));
	}
	return '';
};

/**
 * Step one: the token works, it opens the site's zone, and what we'd do there. Nothing is changed in their account.
 * `taken` lists the addresses already on another Worker; `edge` says one of them is Mint's SEO Worker, which stays.
 */
export const previewChatCloudflare = async (project: any, body: { token?: unknown; address?: unknown }) => {
	const token = typeof body.token === 'string' ? body.token.trim() : '';
	if (token.length < 20) throw new CloudflareError('Paste the API token Cloudflare showed you.');
	const site = siteOf(project, body.address);
	const zone = await findZone(token, site);
	if (!zone)
		throw new CloudflareError(
			`This token can’t see ${site} in Cloudflare. Add the site to the Cloudflare account first, and give the token that zone (Zone Resources → Include → Specific zone, or All zones).`
		);
	const patterns = patternsFor([site, `www.${site}`], zone.name);
	const routes: any[] = (await cf(token, `/zones/${zone.id}/workers/routes`)) || [];
	const script = chatScriptName(project);
	const taken = routes.filter(r => patterns.includes(r.pattern) && r.script && r.script !== script).map(r => ({ pattern: r.pattern, script: r.script }));
	return {
		site,
		zone: zone.name,
		zoneId: zone.id,
		zoneActive: zone.status === 'active',
		account: zone.account?.name || '',
		accountId: zone.account?.id || '',
		script,
		routes: patterns,
		taken,
		edge: taken.some(t => /^mint-edge-/.test(t.script)),
	};
};

/**
 * Installs the Worker and sends the site through it: upload with the project key, add / repoint the routes (fail
 * open), check the site answers through it, save (token sealed). A route on the owner's own Worker is only taken over
 * when `replace` says so; one on Mint's SEO Worker never is.
 */
export const connectChatCloudflare = async (project: any, body: { token?: unknown; address?: unknown; replace?: unknown }) => {
	const doc = await loadSettings();
	const token = String(body.token || '').trim();
	const p = await previewChatCloudflare(project, body);
	if (p.edge)
		throw new CloudflareError(
			`${p.site} already runs Mint’s SEO Worker, and a page runs one Worker. Add the chat to this site with the one-line script instead — the SEO Worker leaves it alone.`,
			409
		);
	if (p.taken.length && body.replace !== true)
		throw new CloudflareError(
			`${p.taken.map(t => t.pattern).join(' and ')} already ${p.taken.length > 1 ? 'go' : 'goes'} through another Worker (${p.taken
				.map(t => t.script)
				.join(', ')}). A page runs one Worker — choose “Replace it” to send it through Mint’s chat Worker instead.`,
			409
		);
	if (!p.accountId) throw new CloudflareError('Cloudflare didn’t say which account the zone is in. Try again in a minute.', 502);

	const key = await ensureProjectKey(project);
	await uploadWorker(token, p.accountId, p.script, key);

	const existing: any[] = (await cf(token, `/zones/${p.zoneId}/workers/routes`)) || [];
	const prev: any[] = doc.cloudflare?.routes || [];
	const routes: { id: string; pattern: string; replaced?: string }[] = [];
	for (const pattern of p.routes) {
		const had = existing.find(r => r.pattern === pattern);
		const route = { pattern, script: p.script, request_limit_fail_open: true };
		const out = had
			? await cf(token, `/zones/${p.zoneId}/workers/routes/${had.id}`, { method: 'PUT', body: route })
			: await cf(token, `/zones/${p.zoneId}/workers/routes`, { method: 'POST', body: route });
		const replaced = had?.script && had.script !== p.script ? had.script : prev.find(r => r.pattern === pattern)?.replaced;
		routes.push({ id: out?.id || had?.id, pattern, ...(replaced && { replaced }) });
	}
	// Moved to another site or zone: the old site's routes come off the Worker.
	if (doc.cloudflare?.zoneId && doc.cloudflare.zoneId !== p.zoneId && doc.cloudflare.token) {
		const old = (() => {
			try {
				return open(doc.cloudflare.token);
			} catch {
				return '';
			}
		})();
		for (const r of prev) if (old) await giveBack(old, doc.cloudflare.zoneId, r).catch(() => null);
	}

	const at = new Date();
	const seen = await throughWorker(p.site);
	const check = seen
		? { ok: true, message: `Your site answers through Mint’s chat Worker (${seen}).`, at }
		: !p.zoneActive
		? { ok: false, message: 'Installed. Your nameservers aren’t on Cloudflare yet, so visitors don’t reach the Worker — it starts when Cloudflare says the site is active.', at }
		: { ok: false, message: 'Installed. Cloudflare can take a minute to start the routes — press Check in a moment.', at };

	const cloudflare = {
		accountId: p.accountId,
		accountName: p.account,
		zoneId: p.zoneId,
		zone: p.zone,
		site: p.site,
		script: p.script,
		routes,
		version: CHAT_WORKER_FILE_VERSION,
		token: seal(token),
		tokenLast4: last4(token),
		installedAt: doc.cloudflare?.installedAt || at,
		updatedAt: at,
		lastCheck: check,
	};
	await ChatbotSettings.updateOne({ _id: doc._id }, { $set: { cloudflare } });
	return { cloudflare: chatCloudflareOf(cloudflare), check };
};

/** The stored Worker and its token, or a plain error when Mint didn't install one. */
const stored = async () => {
	const doc = await loadSettings();
	const s = doc.cloudflare;
	if (!s?.script || !s?.token) throw new CloudflareError('Mint hasn’t put its chat Worker on a site in Cloudflare.', 404);
	let token = '';
	try {
		token = open(s.token);
	} catch {
		throw new CloudflareError('Mint can’t read the saved Cloudflare token any more. Connect Cloudflare again with a new token.', 409);
	}
	return { doc, s, token };
};

/** Pushes the Worker Mint ships now, with the same key. */
export const updateChatCloudflare = async (project: any) => {
	const { doc, s, token } = await stored();
	await uploadWorker(token, s.accountId, s.script, await ensureProjectKey(project));
	const cloudflare = { ...s, version: CHAT_WORKER_FILE_VERSION, updatedAt: new Date() };
	await ChatbotSettings.updateOne({ _id: doc._id }, { $set: { cloudflare } });
	return { cloudflare: chatCloudflareOf(cloudflare) };
};

/** Are the routes still on the Worker, and does the site answer through it. */
export const checkChatCloudflare = async () => {
	const { doc, s, token } = await stored();
	const at = new Date();
	const routes: any[] = await cf(token, `/zones/${s.zoneId}/workers/routes`).catch((e: any) => {
		throw e instanceof CloudflareError ? new CloudflareError(`${e.message} (checking the routes)`, e.status) : e;
	});
	const missing = (s.routes || []).filter((r: any) => !(routes || []).some(x => x.pattern === r.pattern && x.script === s.script));
	let check: { ok: boolean; message: string; at: Date };
	if (missing.length)
		check = { ok: false, message: `${missing.map((r: any) => r.pattern).join(' and ')} no longer go${missing.length > 1 ? '' : 'es'} through Mint’s chat Worker. Connect again to put the route back.`, at };
	else {
		const seen = await throughWorker(s.site, 2);
		check = seen
			? { ok: true, message: `Your site answers through Mint’s chat Worker (${seen}).`, at }
			: { ok: false, message: 'The routes are in place, but your site didn’t answer through the Worker yet. Is the site proxied (orange cloud) and the zone active?', at };
	}
	await ChatbotSettings.updateOne({ _id: doc._id }, { $set: { 'cloudflare.lastCheck': check } });
	return { cloudflare: chatCloudflareOf({ ...s, lastCheck: check }), check };
};

/**
 * Takes the Worker off the site: its routes are deleted (or handed back to the owner's own Worker that had them), the
 * script is deleted from their account, and the token is forgotten. A token that no longer works still lets Mint
 * forget its side, with a note to delete the Worker in Cloudflare by hand.
 */
export const removeChatCloudflare = async () => {
	const doc = await loadSettings();
	const s = doc.cloudflare;
	if (!s?.script) throw new CloudflareError('Mint hasn’t put its chat Worker on a site in Cloudflare.', 404);
	let note = '';
	try {
		const token = open(s.token);
		for (const r of s.routes || []) await giveBack(token, s.zoneId, r).catch((e: any) => (e.upstream === 404 ? null : Promise.reject(e)));
		await cf(token, `/accounts/${s.accountId}/workers/scripts/${s.script}`, { method: 'DELETE', query: { force: 'true' } }).catch((e: any) =>
			e.upstream === 404 ? null : Promise.reject(e)
		);
	} catch (e: any) {
		note = `Mint couldn’t reach your Cloudflare account (${e.message}). Delete the Worker “${s.script}” and its routes there by hand.`;
	}
	await ChatbotSettings.updateOne({ _id: doc._id }, { $unset: { cloudflare: '' } });
	return { removed: !note, note };
};
