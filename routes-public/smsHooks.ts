import express from 'express';
import { MessagingConnection } from '../library/models/tenancy/marketing.model.js';
import { accountFrom, hookUrl } from '../library/functions/marketing/accounts.js';
import { answered, delivered } from '../library/functions/marketing/delivery.js';
import { rateLimit } from '../library/functions/rateLimit.function.js';
import { isId } from '../library/functions/tenancy.function.js';
import { runInScope, runUnscoped } from '../library/functions/tenantScope.function.js';

/**
 * What SMS gateways call back (docs/marketing/EMAIL_SMS.md §21), signed with the project's own keys:
 *   POST /public/sms/<gateway>/<account>/status/<code>   what became of one person's SMS; <code> is theirs (codes.ts)
 *   POST /public/sms/<gateway>/<account>/reply           someone answered
 * They keep working when the widget is off or removed, so STOP always counts.
 */
const router = express.Router();
router.use(express.urlencoded({ extended: false, limit: '100kb', parameterLimit: 200 }));
router.use(rateLimit({ windowMs: 60_000, max: 6000, name: 'sms-hooks' }));

const from = async (req: any) => {
	const { gateway, account } = req.params;
	if (!isId(account)) return null;
	const doc: any = await runUnscoped(() => MessagingConnection.findOne({ _id: account, channel: 'sms', gateway }).select('+credentials').lean());
	const a = accountFrom(doc);
	return a?.gateway.hooks && doc.hooks ? { a, hooks: a.gateway.hooks, scope: { organization: doc.organization, project: doc.project } } : null;
};

const take = (what: 'status' | 'reply') => async (req: any, res: any) => {
	try {
		const f = await from(req);
		if (!f) return res.status(404).end();
		const body = req.body || {};
		// The address as we gave it, not as it got here: a proxy on the way may have changed it, and the signature covers it.
		if (!f.hooks.genuine(f.a.conn, hookUrl(f.a.doc, what, req.params.code), body, req.headers)) return res.status(403).end();
		if (what === 'status') {
			const { id, outcome } = f.hooks.outcome(body);
			await runInScope(f.scope, () => delivered(req.params.code, id, outcome));
			return res.status(204).end();
		}
		const r = f.hooks.reply(body);
		if (r) await runInScope(f.scope, () => answered(r));
		// An empty answer: Twilio itself tells them they're off the list.
		return res.type('text/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
	} catch (e: any) {
		console.error('sms hook:', e?.message);
		if (!res.headersSent) res.status(500).end();
	}
};

router.post('/:gateway/:account/status/:code', take('status'));
router.post('/:gateway/:account/reply', take('reply'));

export default router;
