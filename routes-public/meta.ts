import express from 'express';
import mongoose from 'mongoose';
import TenantProject from '../library/models/tenancy/tenantProject.model.js';
import { runInScope, runUnscoped } from '../library/functions/tenantScope.function.js';
import { handleMetaCall, metaSettings, signedByMeta } from '../library/functions/chatbot/meta.js';

/**
 * /public/meta/:project — a project's Meta webhook (docs/chatbot, Social bot tab). The project's own Meta app calls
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
