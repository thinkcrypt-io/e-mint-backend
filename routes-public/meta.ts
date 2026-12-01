import express from 'express';
import mongoose from 'mongoose';
import TenantProject from '../library/models/tenancy/tenantProject.model.js';
import { runInScope, runUnscoped } from '../library/functions/tenantScope.function.js';
import { eventsOf, handleEvent, handleMetaCall, metaSettings, signedByMeta } from '../library/functions/chatbot/meta.js';
import { GraphError, TOKEN_DEAD } from '../library/functions/chatbot/graph.js';
import { connectionFor, mintMetaApp, noteConnection } from '../library/functions/chatbot/socialConnect.js';

/**
 * /public/meta — Meta's one webhook for Mint's own app, "Mint Social" (docs/social-connect MB-04). Every connected
 * Page and Instagram account calls here; each entry is routed by its id (Page id for `object: page`, Instagram
 * account id for `object: instagram`) to its SocialConnection, then answered in that project's scope.
 *
 *   GET  ?hub.mode=subscribe&hub.verify_token=META_VERIFY_TOKEN&hub.challenge=…
 *   POST signed x-hub-signature-256 with META_APP_SECRET
 *
 * /public/meta/:project — a project's Meta webhook — a project's Meta webhook (docs/chatbot, Social bot tab). The project's own Meta app calls
 * it for its Facebook Page's and Instagram's messages.
 *
 *   GET  ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…   Meta checking the address: the challenge back
 *   POST                                                          messages, signed x-hub-signature-256 with the app
 *                                                                 secret on the raw body (server.ts keeps it)
 *
 * By project id, not its address: renaming the project mustn't break the Meta app. 200 at once, then the work —
 * Meta retries slow webhooks and turns off ones that keep failing.
 */
const router = express.Router();

const projectOf = async (id: string) => {
	if (!mongoose.isValidObjectId(id)) return null;
	const p: any = await runUnscoped(() => TenantProject.findById(id).lean());
	return p && p.isActive !== false ? p : null;
};

router.get('/', (req: any, res) => {
	const app = mintMetaApp();
	if (req.query['hub.mode'] === 'subscribe' && app.verifyToken && String(req.query['hub.verify_token'] || '') === app.verifyToken)
		return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] || ''));
	res.status(403).send('Forbidden');
});

/** One entry of Mint's app's webhook: find its Page's project and answer each message there. */
const routeEntry = async (channel: 'messenger' | 'instagram', entry: any) => {
	const c: any = await connectionFor(channel, String(entry?.id || ''));
	if (!c) return; // a Page no project has (any more): nothing to do
	if (!c.pageToken) return noteConnection(c._id, { lastError: 'The Page’s token can’t be read — connect the Page again.', lastErrorAt: new Date() });
	const project: any = await runUnscoped(() => TenantProject.findById(c.project).lean());
	if (!project || project.isActive === false) return;
	await noteConnection(c._id, { lastEventAt: new Date() });
	if (channel === 'messenger' ? c.messenger === false : c.instagram === false) return;
	const link = { appId: mintMetaApp().id, selfIds: [c.pageId, c.igId].filter(Boolean), pageToken: c.pageToken };
	const scope = { organization: project.organization, project: project._id };
	for (const event of entry?.messaging || []) {
		try {
			await runInScope(scope, () => handleEvent(project, link, channel, event));
		} catch (e: any) {
			console.error('meta webhook (Mint app)', channel, e?.message);
			const dead = e instanceof GraphError && e.code !== undefined && TOKEN_DEAD.has(e.code);
			await noteConnection(c._id, {
				lastError: String(dead ? 'Facebook no longer accepts this Page’s token — connect the Page again.' : e?.message || 'Something went wrong answering a message.').slice(0, 300),
				lastErrorAt: new Date(),
				...(dead && { status: 'token_invalid' }),
			});
			if (dead) return;
		}
	}
};

router.post('/', (req: any, res) => {
	const app = mintMetaApp();
	if (!app.secret || !signedByMeta(req.rawBody, String(req.headers['x-hub-signature-256'] || ''), app.secret)) return res.status(401).send('Bad signature');
	res.status(200).send('EVENT_RECEIVED');
	const { channel, entries } = eventsOf(req.body);
	if (!channel) return;
	Promise.all(entries.map((entry) => routeEntry(channel, entry).catch((e: any) => console.error('meta webhook (Mint app):', e?.message)))).catch(() => null);
});

router.get('/:project', async (req: any, res) => {
	try {
		const project = await projectOf(String(req.params.project));
		if (!project) return res.status(404).send('Not found');
		const s: any = await runInScope({ organization: project.organization, project: project._id }, () => metaSettings());
		const token = String(req.query['hub.verify_token'] || '');
		if (req.query['hub.mode'] === 'subscribe' && s?.metaVerifyToken && token === s.metaVerifyToken)
			return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] || ''));
		res.status(403).send('Forbidden');
	} catch (e: any) {
		console.error('meta webhook check:', e?.message);
		res.status(500).send('Something went wrong');
	}
});

router.post('/:project', async (req: any, res) => {
	try {
		const project = await projectOf(String(req.params.project));
		if (!project) return res.status(404).send('Not found');
		const scope = { organization: project.organization, project: project._id };
		const s: any = await runInScope(scope, () => metaSettings());
		if (!s || !signedByMeta(req.rawBody, String(req.headers['x-hub-signature-256'] || ''), s.appSecret)) return res.status(401).send('Bad signature');
		res.status(200).send('EVENT_RECEIVED');
		// Off for the project, or the bot not live: reply() answers the fallback (or nothing), as on the website.
		runInScope(scope, () => handleMetaCall(project, s, req.body)).catch((e: any) => console.error('meta webhook:', e?.message));
	} catch (e: any) {
		console.error('meta webhook:', e?.message);
		if (!res.headersSent) res.status(500).send('Something went wrong');
	}
});

export default router;
