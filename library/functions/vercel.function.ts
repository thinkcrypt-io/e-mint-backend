import crypto from 'node:crypto';
import WebsiteSettings from '../models/tenancy/websiteSettings.model.js';
import { open, seal, last4 } from '../../lib/crypto/secret.js';
import { ensureProjectKey } from './projectKey.function.js';
import { fetchPage } from './siteCheck.function.js';
import { connectionOf, edgeOf, forgetSite, loadSite, vercelOf, VERCEL_RULES_VERSION } from './siteConfig.function.js';
import { pathCandidates } from './siteHead.function.js';
import { compiledModel, syncDynamicModels } from './dynamicModels.function.js';
import ModelDefinition from '../models/builder/modelDefinition.model.js';

/**
 * Connect Vercel (docs/site-connect SC-18): Mint writes a few routing rules into the site owner's OWN Vercel project
 * with a token they make for it. Vercel's project routing rules take effect at once (no redeploy), so the site gets,
 * on its own domain:
 *   mint-mark       `x-mint-edge: vercel-<v>` on every answer — setup's ownership check and the daily watch see it
 *   mint-trackjs    /_mint/track.js        → Mint's tracker (first party, past ad blockers)
 *   mint-api        /_mint/api/{track,site/tags,site/head} → Mint, the visitor's address in X-Vercel-Forwarded-For
 *   mint-robots     /robots.txt  → Mint's, only with Site setup's switch on (edge.robots)
 *   mint-sitemap    /sitemap.xml → Mint's, only with its switch on (edge.sitemap)
 *   mint-redirect-N Site setup's redirects
 *   mint-preview-N  the pages added to Website → SEO, for link-preview bots ONLY → a head-only page from
 *                   /site/head?format=page. Search engines and people always get the site itself (no cloaking).
 * Vercel can't change the HTML on the way through, so the page still carries the (first-party) snippet.
 *
 * Mint's rules all have ids starting `mint-` and go first; the owner's own rules are kept exactly as they were. Mint
 * never publishes over the owner's unpublished rule changes (a staging version): it asks them to publish or discard
 * those first. The token is sealed at rest (D8) and only used here.
 */

export { vercelOf, VERCEL_RULES_VERSION };
export const MARK = `vercel-${VERCEL_RULES_VERSION}`;
export const TOKEN_URL = 'https://vercel.com/account/settings/tokens';

const API = () => String(process.env.VERCEL_API_BASE || 'https://api.vercel.com').replace(/\/+$/, '');
/** Mint's site API as the owner's Vercel project reaches it (the same one the Worker uses). */
const MINT_API = () => String(process.env.EDGE_MINT_API || 'https://api.mintapp.cloud/public/api').replace(/\/+$/, '');
const TRACK_JS = () => `${MINT_API().replace(/\/api$/, '')}/track.js`;
const MAX_PREVIEW_RULES = 4;
const MAX_SRC = 3000;
/** Link-preview fetchers only — never a search engine's crawler (Googlebot, Bingbot, Applebot…). */
export const PREVIEW_BOTS =
	'(?i).*(facebookexternalhit|twitterbot|linkedinbot|whatsapp|slackbot|discordbot|telegrambot|skypeuripreview|redditbot|pinterestbot|embedly).*';

export class VercelError extends Error {
	constructor(
		message: string,
		public status = 400,
		public upstream = 0
	) {
		super(message);
	}
}

const explain = (status: number, err: { code?: string; message?: string } = {}) => {
	if (status === 401 || err.code === 'invalidToken' || err.code === 'not_authorized')
		return 'Vercel doesn’t accept this token. Check you copied all of it, and that it isn’t expired or deleted.';
	if (status === 403) return 'This token can’t reach that project. Make it for the team (scope) the site is in.';
	if (status === 429) return 'Vercel is asking Mint to slow down. Try again in a minute.';
	return err.message ? `Vercel said: ${err.message}` : `Vercel answered ${status}.`;
};

type VcInit = { method?: string; body?: any; teamId?: string; query?: Record<string, string> };

/** One Vercel API call with the owner's token: the JSON, or a VercelError in plain words. */
export const vc = async (token: string, path: string, init: VcInit = {}) => {
	const url = new URL(`${API()}${path}`);
	if (init.teamId) url.searchParams.set('teamId', init.teamId);
	for (const [k, v] of Object.entries(init.query || {})) url.searchParams.set(k, v);
	const res = await fetch(url, {
		method: init.method || 'GET',
		headers: { authorization: `Bearer ${token}`, ...(init.body !== undefined && { 'content-type': 'application/json' }) },
		body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
		signal: AbortSignal.timeout(20000),
	}).catch((e: any) => e as Error);
	if (res instanceof Error) throw new VercelError(`Couldn’t reach Vercel (${res.name === 'TimeoutError' ? 'it took too long' : res.message}).`, 502);
	const json: any = await res.json().catch(() => ({}));
	if (!res.ok) throw new VercelError(explain(res.status, json.error), res.status === 401 || res.status === 403 ? 400 : 502, res.status);
	return json;
};

const hostOf = (h: string) => String(h || '').toLowerCase().split(':')[0].replace(/\.$/, '');

/** The Vercel project that serves one of the site's addresses, looked for in every scope the token opens. */
export const findProject = async (token: string, hostnames: string[]) => {
	const hosts = hostnames.map(hostOf);
	const teams: any[] = (await vc(token, '/v2/teams', { query: { limit: '50' } }).catch((e: any) => (e.upstream === 403 ? { teams: [] } : Promise.reject(e)))).teams || [];
	// A token made for one team only can't list the personal scope; that's fine.
	const scopes: { teamId: string; name: string }[] = [...teams.map(t => ({ teamId: t.id, name: t.name || t.slug || '' })), { teamId: '', name: 'Personal account' }];
	for (const scope of scopes) {
		let from = '';
		for (let page = 0; page < 10; page++) {
			const out: any = await vc(token, '/v10/projects', { teamId: scope.teamId, query: { limit: '100', ...(from && { until: from }) } }).catch((e: any) =>
				e.upstream === 403 || e.upstream === 404 ? null : Promise.reject(e)
			);
			if (!out) break;
			for (const p of out.projects || []) {
				const domains: string[] = [...(p.targets?.production?.alias || []), ...(p.alias || []).map((a: any) => a?.domain || a)].map(hostOf).filter(Boolean);
				const match = hosts.filter(h => domains.includes(h));
				if (match.length) return { teamId: scope.teamId, teamName: scope.name, projectId: p.id, projectName: p.name, domains: match };
			}
			from = out.pagination?.next ? String(out.pagination.next) : '';
			if (!from) break;
		}
	}
	return null;
};

/* ------------------------------------------------------------- the rules */

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A path Mint can put in a rule (and in the query it rewrites to) as it is. */
const plainPath = (p: string) => /^\/[A-Za-z0-9\-._~/%]*$/.test(p);

export type Rule = { id: string; name: string; route: Record<string, any> };

/**
 * Mint's rules for this site, given how many Vercel lets it add. Redirects and preview pages are cut to fit; `cut`
 * says what was left out.
 */
export const buildRules = (o: { key: string; edge: { bypass: boolean; robots: boolean; sitemap: boolean }; redirects: any[]; pages: string[]; room: number }) => {
	const mark: Rule = { id: 'mint-mark', name: 'Mint: marks the site as connected', route: { src: '^/(.*)$', headers: { 'x-mint-edge': MARK }, continue: true } };
	// Paused: only the header stays (it changes nothing a visitor sees), so the daily check still finds the site.
	if (o.edge.bypass) return { rules: [mark], cut: { redirects: 0, pages: 0 }, previewPages: 0 };
	const k = encodeURIComponent(o.key);
	const rules: Rule[] = [
		mark,
		{ id: 'mint-trackjs', name: 'Mint: tracker script', route: { src: '^/_mint/track\\.js$', dest: TRACK_JS() } },
		{
			id: 'mint-api',
			name: 'Mint: tracker calls',
			route: {
				src: '^/_mint/api/(track|site/tags|site/head)$',
				dest: `${MINT_API()}/$1`,
				transforms: [{ type: 'request.headers', op: 'set', target: { key: 'x-mint-edge' }, args: MARK }],
			},
		},
	];
	if (o.edge.robots) rules.push({ id: 'mint-robots', name: 'Mint: robots.txt', route: { src: '^/robots\\.txt$', dest: `${MINT_API()}/site/robots.txt?apiKey=${k}` } });
	if (o.edge.sitemap)
		rules.push({
			id: 'mint-sitemap',
			name: 'Mint: sitemap.xml',
			route: { src: '^/sitemap\\.xml$', has: [{ type: 'host', value: '(?<host>.+)' }], dest: `${MINT_API()}/site/sitemap.xml?apiKey=${k}&origin=https://$host` },
		});
	let room = Math.max(0, o.room - rules.length);

	const redirects = (o.redirects || [])
		.map((r: any) => ({ from: pathCandidates(r.from).path, to: String(r.to || ''), permanent: r.permanent !== false }))
		.filter(r => r.from && r.to && r.from !== '/' && plainPath(r.from));
	// Previews come before the redirects that don't fit: one rule covers many pages.
	const pages = [...new Set(o.pages.filter(plainPath))].sort((a, b) => (a === '/' ? -1 : b === '/' ? 1 : a.localeCompare(b)));
	const chunks: string[][] = [];
	for (const p of pages) {
		const alt = escRe(p.slice(1).replace(/\/+$/, ''));
		const last = chunks[chunks.length - 1];
		if (last && last.join('|').length + alt.length + 1 < MAX_SRC) last.push(alt);
		else chunks.push([alt]);
	}
	const previewRules = Math.min(chunks.length, MAX_PREVIEW_RULES, room);
	room -= previewRules;
	const redirectRules = Math.min(redirects.length, room);
	redirects.slice(0, redirectRules).forEach((r, i) =>
		rules.push({
			id: `mint-redirect-${i + 1}`,
			name: `Mint: redirect ${r.from}`.slice(0, 200),
			route: { src: `^${escRe(r.from.replace(/\/+$/, ''))}/?$`, status: r.permanent ? 301 : 302, headers: { Location: r.to } },
		})
	);
	let previewPages = 0;
	chunks.slice(0, previewRules).forEach((c, i) => {
		previewPages += c.length;
		rules.push({
			id: `mint-preview-${i + 1}`,
			name: `Mint: link previews (${c.length} page${c.length === 1 ? '' : 's'})`,
			route: {
				src: `^/(${c.join('|')})/?$`,
				has: [{ type: 'header', key: 'user-agent', value: PREVIEW_BOTS }],
				dest: `${MINT_API()}/site/head?format=page&path=/$1&apiKey=${k}`,
			},
		});
	});
	return { rules, cut: { redirects: redirects.length - redirectRules, pages: pages.length - previewPages }, previewPages };
};

const hashOf = (rules: Rule[]) => crypto.createHash('sha256').update(JSON.stringify(rules)).digest('hex').slice(0, 16);

/** The pages added to Website → SEO and published (the ones that are Mint's, D4), as the Worker gets them. */
const seoPages = async () => {
	// Outside a request (the daily watch, a sync after a save elsewhere) the scope's models may not be built yet.
	await syncDynamicModels();
	const defs: any[] = await ModelDefinition.find({ route: { $in: ['pages', 'seo'] } }, { name: 1, route: 1 }).lean();
	const pagesDef = defs.find(d => d.route === 'pages');
	const seoDef = defs.find(d => d.route === 'seo');
	if (!pagesDef || !seoDef) return [];
	const [Pages, Seo]: any[] = [compiledModel(pagesDef.name), compiledModel(seoDef.name)];
	if (!Pages || !Seo) return [];
	const withSeo = await Seo.distinct('page');
	const list: any[] = withSeo.length ? await Pages.find({ _id: { $in: withSeo }, status: 'published' }, { path: 1 }).limit(5000).lean() : [];
	return [...new Set(list.filter(p => p.path).map(p => pathCandidates(p.path).path))];
};

const settingsNow = async (project: any) => {
	await loadSite(project);
	const doc: any = await WebsiteSettings.findOne({}, { connection: 1, edge: 1, redirects: 1 }).lean();
	return { doc, c: connectionOf(doc), raw: doc?.connection || {} };
};

/** The live rules, refusing while the owner has unpublished rule changes of their own. */
const liveRules = async (token: string, at: { teamId: string; projectId: string }) => {
	const versions: any = await vc(token, `/v1/projects/${at.projectId}/routes/versions`, { teamId: at.teamId });
	const staged = (versions.versions || []).find((v: any) => v.isStaging);
	if (staged)
		throw new VercelError(
			'Your Vercel project has routing rule changes that aren’t published yet. Publish or discard them in Vercel (Project → Settings → Routing), then try again — Mint won’t publish your changes for you.',
			409
		);
	const out: any = await vc(token, `/v1/projects/${at.projectId}/routes`, { teamId: at.teamId });
	const routes: any[] = out.routes || [];
	const theirs = routes
		.filter(r => !String(r.id || '').startsWith('mint-'))
		.map(r => {
			const { staged: _s, routeType: _t, ...keep } = r;
			return keep;
		});
	const ours = routes.filter(r => String(r.id || '').startsWith('mint-')).map(r => ({ id: r.id, name: r.name, route: r.route }));
	return { theirs, ours, max: Number(out.limit?.maxRoutes) || 100 };
};

/** Mint's rules first, then the owner's exactly as they were — staged and published as one version. */
const publish = async (token: string, at: { teamId: string; projectId: string }, mint: Rule[], theirs: any[]) => {
	const staged: any = await vc(token, `/v1/projects/${at.projectId}/routes`, { method: 'PUT', teamId: at.teamId, body: { routes: [...mint, ...theirs], overwrite: true } });
	const id = staged?.version?.id;
	if (!id) throw new VercelError('Vercel didn’t say which version it saved. Try again in a minute.', 502);
	await vc(token, `/v1/projects/${at.projectId}/routes/versions`, { method: 'POST', teamId: at.teamId, body: { action: 'promote', id } });
	return id;
};

/** Mint's rules for the site as its settings stand now, fitted to the room the owner's rules leave. */
const rulesFor = async (project: any, doc: any, max: number, theirs: number) => {
	const key = await ensureProjectKey(project);
	const room = max - theirs;
	const built = buildRules({ key, edge: edgeOf(doc), redirects: doc?.redirects || [], pages: await seoPages(), room });
	if (built.rules.length > room)
		throw new VercelError(
			`Your Vercel project has ${theirs} routing rule${theirs === 1 ? '' : 's'} of its own and Vercel allows ${max}. Mint needs room for ${built.rules.length}.`,
			409
		);
	return built;
};

/** Waits (up to ~25 s) for the site to answer with Mint's mark; `status` is the last answer's. */
const throughRules = async (siteUrl: string, tries = 8) => {
	let last = { mark: '', status: 0 };
	for (let i = 0; i < tries; i++) {
		const sep = siteUrl.includes('?') ? '&' : '?';
		const page = await fetchPage(`${siteUrl}${sep}mint-check=${Date.now()}`);
		if (typeof page !== 'string') {
			last = { mark: String(page.headers['x-mint-edge'] || '').trim(), status: page.status };
			if (last.mark.startsWith('vercel')) return last;
		}
		if (i < tries - 1) await new Promise(r => setTimeout(r, Number(process.env.VERCEL_CHECK_WAIT_MS || 3000)));
	}
	return last;
};

/**
 * Step one of connecting: the token works, which project serves the site, and what Mint would add there. Nothing
 * changes in their account yet.
 */
export const previewVercel = async (project: any, token: unknown) => {
	if (typeof token !== 'string' || token.trim().length < 16) throw new VercelError('Paste the token Vercel showed you.');
	const { doc, c } = await settingsNow(project);
	if (!c.hostnames.length) throw new VercelError('Add your site’s address first (step 1).');
	const found = await findProject(token.trim(), c.hostnames);
	if (!found)
		throw new VercelError(
			`This token can’t see a Vercel project serving ${hostOf(c.hostnames[0])}. Make the token for the team the site is in, and check the domain is on the project’s Domains page.`
		);
	const live = await liveRules(token.trim(), found);
	const { rules, cut, previewPages } = await rulesFor(project, doc, live.max, live.theirs.length);
	return {
		team: found.teamName,
		project: found.projectName,
		domains: found.domains,
		adds: rules.map(r => r.name),
		previewPages,
		cut,
		theirs: live.theirs.length,
		max: live.max,
	};
};

/** Writes Mint's rules into the project, checks the site through them, and saves the connection (token sealed). */
export const connectVercel = async (project: any, body: { token?: unknown }) => {
	const token = typeof body.token === 'string' ? body.token.trim() : '';
	if (token.length < 16) throw new VercelError('Paste the token Vercel showed you.');
	const { doc, c, raw } = await settingsNow(project);
	if (!c.hostnames.length) throw new VercelError('Add your site’s address first (step 1).');
	const found = await findProject(token, c.hostnames);
	if (!found) throw new VercelError(`This token can’t see a Vercel project serving ${hostOf(c.hostnames[0])}.`);
	const live = await liveRules(token, found);
	const built = await rulesFor(project, doc, live.max, live.theirs.length);

	const before = c.siteUrl ? await fetchPage(c.siteUrl) : 'no address';
	const beforeStatus = typeof before === 'string' ? 0 : before.status;
	await publish(token, found, built.rules, live.theirs);

	const at = new Date();
	const after = c.siteUrl ? await throughRules(c.siteUrl) : { mark: '', status: 0 };
	if (beforeStatus && beforeStatus < 500 && after.status >= 500) {
		await publish(token, found, live.ours, live.theirs).catch(() => null);
		throw new VercelError(`Your site answered ${after.status} after Mint’s rules went in (it answers ${beforeStatus} without them), so Mint took them off again. Your site is as it was.`, 409);
	}
	const check = after.mark
		? { ok: true, message: `Your site answers with Mint’s rules (${after.mark}).`, at }
		: { ok: false, message: 'The rules are in. Vercel can take a moment to start them — press Check in a moment.', at };

	const vercel = {
		teamId: found.teamId,
		teamName: found.teamName,
		projectId: found.projectId,
		projectName: found.projectName,
		domains: found.domains,
		ruleCount: built.rules.length,
		previewPages: built.previewPages,
		cut: built.cut,
		hash: hashOf(built.rules),
		version: VERCEL_RULES_VERSION,
		token: seal(token),
		tokenLast4: last4(token),
		installedAt: raw.vercel?.installedAt || at,
		syncedAt: at,
		lastCheck: check,
	};
	const connection = { ...raw, mode: 'vercel', vercel, step: Math.max(c.step, 3), ...(after.mark && { edgeSeenAt: at }) };
	await WebsiteSettings.updateOne({}, { $set: { connection, 'edge.bypass': false } });
	forgetSite(project);
	return { vercel: vercelOf(vercel), check, connection: connectionOf({ connection }) };
};

const stored = async (project: any) => {
	const { doc, c, raw } = await settingsNow(project);
	const v = raw.vercel;
	if (!v?.projectId || !v?.token) throw new VercelError('This site isn’t connected to Vercel through Mint.', 404);
	let token = '';
	try {
		token = open(v.token);
	} catch {
		throw new VercelError('Mint can’t read the saved Vercel token any more. Connect Vercel again with a new token.', 409);
	}
	return { doc, c, raw, v, token };
};

/**
 * Brings Mint's rules in line with the site's settings (redirects, robots / sitemap switches, pages added to SEO,
 * Disconnect's pass-through). Writes only when Mint's part changed, unless `force`.
 */
export const syncVercel = async (project: any, { force = false } = {}) => {
	const { doc, raw, v, token } = await stored(project);
	const live = await liveRules(token, v);
	const built = await rulesFor(project, doc, live.max, live.theirs.length);
	const hash = hashOf(built.rules);
	const same = hash === v.hash && live.ours.map(r => r.id).join() === built.rules.map(r => r.id).join();
	if (!same || force) await publish(token, v, built.rules, live.theirs);
	const vercel = { ...v, ruleCount: built.rules.length, previewPages: built.previewPages, cut: built.cut, hash, version: VERCEL_RULES_VERSION, syncedAt: new Date() };
	await WebsiteSettings.updateOne({}, { $set: { 'connection.vercel': vercel } });
	forgetSite(project);
	return { changed: !same, vercel: vercelOf(vercel), connection: connectionOf({ connection: { ...raw, vercel } }) };
};

/** Sync after a save, quietly: only for sites connected through Vercel. */
export const syncVercelQuietly = (project: any) =>
	WebsiteSettings.findOne({}, { 'connection.mode': 1, 'connection.vercel.projectId': 1 })
		.lean()
		.then((d: any) => (d?.connection?.mode === 'vercel' && d.connection.vercel?.projectId ? syncVercel(project) : null))
		.catch((e: any) => console.error('vercel sync:', e?.message));

/** Are Mint's rules still in the project, and is the site answering with them. */
export const checkVercel = async (project: any) => {
	const { doc, c, raw, v, token } = await stored(project);
	const at = new Date();
	const out: any = await vc(token, `/v1/projects/${v.projectId}/routes`, { teamId: v.teamId });
	const ids = new Set((out.routes || []).filter((r: any) => !r.staged).map((r: any) => r.id));
	let check: { ok: boolean; message: string; at: Date };
	const paused = !!doc?.edge?.bypass;
	if (!ids.has('mint-mark') || (!paused && !ids.has('mint-trackjs')))
		check = { ok: false, message: 'Mint’s routing rules aren’t in your Vercel project any more. Press Sync now to put them back.', at };
	else {
		const seen = c.siteUrl ? await throughRules(c.siteUrl, 2) : null;
		check = seen?.mark
			? { ok: true, message: `Your site answers with Mint’s rules (${seen.mark}).`, at }
			: { ok: false, message: 'The rules are in your project, but the site didn’t answer with them. Is the domain on this Vercel project?', at };
	}
	await WebsiteSettings.updateOne({}, { $set: { 'connection.vercel.lastCheck': check } });
	forgetSite(project);
	return { vercel: vercelOf({ ...v, lastCheck: check }), check, connection: connectionOf({ connection: { ...raw, vercel: { ...v, lastCheck: check } } }) };
};

/** Takes Mint's rules out of the project (the owner's stay as they are) and forgets the token. */
export const removeVercel = async (project: any) => {
	const { raw } = await settingsNow(project);
	const v = raw.vercel;
	if (!v?.projectId) throw new VercelError('This site isn’t connected to Vercel through Mint.', 404);
	let note = '';
	try {
		const token = open(v.token);
		const live = await liveRules(token, v);
		if (live.ours.length) await publish(token, v, [], live.theirs);
	} catch (e: any) {
		if (e instanceof VercelError && e.status === 409) throw e; // their unpublished changes: nothing forgotten yet
		note = `Mint couldn’t reach your Vercel project (${e.message}). Delete the rules starting “Mint:” in Vercel → Project → Settings → Routing by hand.`;
	}
	const rest = { ...raw };
	delete rest.vercel;
	await WebsiteSettings.updateOne({}, { $unset: { 'connection.vercel': '' } });
	forgetSite(project);
	return { removed: !note, note, connection: connectionOf({ connection: rest }) };
};
