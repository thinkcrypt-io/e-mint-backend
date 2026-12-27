import express from 'express';
import mongoose from 'mongoose';
import TenantProject from '../library/models/tenancy/tenantProject.model.js';
import { runInScope, runUnscoped } from '../library/functions/tenantScope.function.js';
import { eventsOf, handleEvent, handleMetaCall, metaSettings, signedByMeta } from '../library/functions/chatbot/meta.js';
import { SocialDataDeletion } from '../library/models/tenancy/socialConnection.model.js';
import { GraphError, TOKEN_DEAD } from '../library/functions/chatbot/graph.js';
import { connectionForNumber, markWaDead, noteWa } from '../library/functions/chatbot/whatsappConnect.js';
import { handleWaChange, waChangesOf } from '../library/functions/chatbot/whatsapp.js';
import { connectionFor, deauthorize, deleteUserData, markDead, mintMetaApp, noteConnection, readSignedRequest } from '../library/functions/chatbot/socialConnect.js';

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
	const link = { appId: mintMetaApp().id, selfIds: [c.pageId, c.igId].filter(Boolean), pageToken: c.pageToken, pageId: String(c.pageId) };
	const scope = { organization: project.organization, project: project._id };
	for (const event of entry?.messaging || []) {
		try {
			await runInScope(scope, () => handleEvent(project, link, channel, event));
		} catch (e: any) {
			console.error('meta webhook (Mint app)', channel, e?.message);
			const dead = e instanceof GraphError && e.code !== undefined && TOKEN_DEAD.has(e.code);
			if (dead) return markDead(c, 'Facebook no longer accepts this Page’s token — connect the Page again.');
			await noteConnection(c._id, { lastError: String(e?.message || 'Something went wrong answering a message.').slice(0, 300), lastErrorAt: new Date() });
		}
	}
};

/** One WhatsApp change of Mint's app's webhook (docs/social-connect/WHATSAPP.md WA-02): find its number's project and answer there. */
const routeWaChange = async (ch: { phoneNumberId: string; field: string; value: any }) => {
	const c: any = await connectionForNumber(ch.phoneNumberId);
	if (!c) return; // a number no project has (any more)
	if (!c.token) return noteWa(c._id, { lastError: 'The number’s token can’t be read — connect WhatsApp again.', lastErrorAt: new Date() });
	const project: any = await runUnscoped(() => TenantProject.findById(c.project).lean());
	if (!project || project.isActive === false) return;
	await noteWa(c._id, { lastEventAt: new Date() });
	if (c.on === false && ch.field !== 'smb_message_echoes') return;
	try {
		const r = await runInScope({ organization: project.organization, project: project._id }, () => handleWaChange(project, { phoneNumberId: c.phoneNumberId, token: c.token }, ch.field, ch.value));
		if (r.failed) await noteWa(c._id, { lastError: r.failed, lastErrorAt: new Date() });
	} catch (e: any) {
		console.error('meta webhook (WhatsApp):', e?.message);
		if (e instanceof GraphError && e.code !== undefined && TOKEN_DEAD.has(e.code)) return markWaDead(c, 'Meta no longer accepts this number’s token — connect WhatsApp again.');
		await noteWa(c._id, { lastError: String(e?.message || 'Something went wrong answering a message.').slice(0, 300), lastErrorAt: new Date() });
	}
};

router.post('/', (req: any, res) => {
	const app = mintMetaApp();
	if (!app.secret || !signedByMeta(req.rawBody, String(req.headers['x-hub-signature-256'] || ''), app.secret)) return res.status(401).send('Bad signature');
	res.status(200).send('EVENT_RECEIVED');
	if (req.body?.object === 'whatsapp_business_account') {
		Promise.all(waChangesOf(req.body).map((ch) => routeWaChange(ch).catch((e: any) => console.error('meta webhook (WhatsApp):', e?.message)))).catch(() => null);
		return;
	}
	const { channel, entries } = eventsOf(req.body);
	if (!channel) return;
	Promise.all(entries.map((entry) => routeEntry(channel, entry).catch((e: any) => console.error('meta webhook (Mint app):', e?.message)))).catch(() => null);
});

/*
 * Meta's required callbacks for Mint's app (docs/social-connect MB-05, D9). Both get a form-encoded signed_request.
 *   POST /deauthorize      the person removed the app → their Pages are marked token_invalid (the project is told)
 *   POST /data-deletion    the person asked for their data to go → { url, confirmation_code }
 *   GET  /deletion/:code   the status page Meta links the person to
 */
const form = express.urlencoded({ extended: false, limit: '20kb' });

router.post('/deauthorize', form, async (req: any, res) => {
	const who = readSignedRequest(String(req.body?.signed_request || ''));
	if (!who) return res.status(400).send('Bad signed_request');
	try {
		await deauthorize(who.userId);
		res.status(200).json({ success: true });
	} catch (e: any) {
		console.error('meta deauthorize:', e?.message);
		res.status(500).send('Something went wrong');
	}
});

router.post('/data-deletion', form, async (req: any, res) => {
	const who = readSignedRequest(String(req.body?.signed_request || ''));
	if (!who) return res.status(400).json({ error: 'Bad signed_request' });
	try {
		const out = await deleteUserData(who.userId);
		res.status(200).json({ url: out.url, confirmation_code: out.code });
	} catch (e: any) {
		console.error('meta data deletion:', e?.message);
		res.status(500).json({ error: 'Something went wrong' });
	}
});

const esc = (v: string) => v.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
router.get('/deletion/:code', async (req: any, res) => {
	const code = String(req.params.code || '').slice(0, 40);
	const d: any = /^[A-Za-z0-9_-]+$/.test(code) ? await SocialDataDeletion.findOne({ code }).lean() : null;
	const body = d
		? `<h1>Your data is deleted</h1><p>Confirmation code <code>${esc(code)}</code>, ${new Date(d.createdAt).toUTCString()}.</p><p>Mint removed ${d.pages} connected Facebook Page${d.pages === 1 ? '' : 's'} and WhatsApp number${d.pages === 1 ? '' : 's'}, and their access tokens. Conversations a business had with its customers stay with that business.</p>`
		: `<h1>Not found</h1><p>There’s no deletion request with that code. Codes are kept for 90 days.</p>`;
	res.status(d ? 200 : 404).type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mint Social: data deletion</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:64px auto;padding:0 20px;color:#111">${body}<p style="color:#666">Mint Social, by Thinkcrypt — <a href="https://mintapp.shop/privacy">Privacy policy</a></p></body>`);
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
