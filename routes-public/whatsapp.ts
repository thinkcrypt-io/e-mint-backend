import express from 'express';
import mongoose from 'mongoose';
import TenantProject from '../library/models/tenancy/tenantProject.model.js';
import { runInScope, runUnscoped } from '../library/functions/tenantScope.function.js';
import { signedByMeta } from '../library/functions/chatbot/graph.js';
import { handleOwnWaCall, waSettings } from '../library/functions/chatbot/whatsapp.js';

/**
 * /public/whatsapp/:project — a project's WhatsApp webhook when it uses its own Meta app
 * (docs/social-connect/WHATSAPP.md W11, WA-04). Mint's own app uses /public/meta instead.
 *
 *   GET  ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…   Meta checking the address: the challenge back
 *   POST                                                          messages, signed x-hub-signature-256 with the
 *                                                                 project's App secret (server.ts keeps the raw body)
 *
 * 200 at once, then the work: Meta retries slow webhooks.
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
		const s: any = await runInScope({ organization: project.organization, project: project._id }, () => waSettings());
		if (req.query['hub.mode'] === 'subscribe' && s?.waVerifyToken && String(req.query['hub.verify_token'] || '') === s.waVerifyToken)
			return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] || ''));
		res.status(403).send('Forbidden');
	} catch (e: any) {
		console.error('whatsapp webhook check:', e?.message);
		res.status(500).send('Something went wrong');
	}
});

router.post('/:project', async (req: any, res) => {
	try {
		const project = await projectOf(String(req.params.project));
		if (!project) return res.status(404).send('Not found');
		const scope = { organization: project.organization, project: project._id };
		const s: any = await runInScope(scope, () => waSettings());
		if (!s || !signedByMeta(req.rawBody, String(req.headers['x-hub-signature-256'] || ''), s.appSecret)) return res.status(401).send('Bad signature');
		res.status(200).send('EVENT_RECEIVED');
		runInScope(scope, () => handleOwnWaCall(project, s, req.body)).catch((e: any) => console.error('whatsapp webhook:', e?.message));
	} catch (e: any) {
		console.error('whatsapp webhook:', e?.message);
		if (!res.headersSent) res.status(500).send('Something went wrong');
	}
});

export default router;
