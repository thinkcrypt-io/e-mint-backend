import express from 'express';
import { CampaignRecipient, MarketingCampaign, MarketingContact, MarketingSettings } from '../library/models/tenancy/marketing.model.js';
import { runInScope, runUnscoped } from '../library/functions/tenantScope.function.js';
import { rateLimit } from '../library/functions/rateLimit.function.js';
import { isBotAgent } from '../library/functions/botDetect.function.js';
import { count } from '../library/functions/marketing/common.js';
import { linksIn } from '../library/functions/marketing/sms.js';

/**
 * The links in marketing SMS (docs/marketing/EMAIL_SMS.md E7): /public/l/<code>, reached as mintapp.shop/l/<code>.
 *   <8 characters>        that person's stop page. Opening it changes nothing — phones and chat apps open links by
 *                         themselves to show a preview — only its button does.
 *   <8 characters><1-9>   a link of the campaign: counted, then on to the address the business wrote.
 * They keep working when the widget is off or removed (E1e).
 */
const router = express.Router();

const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>
<style>
:root{color-scheme:light dark;--bg:#f5f5f4;--card:#fff;--fg:#1c1917;--muted:#57534e;--line:#e7e5e4;--btn:#1c1917;--btnfg:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#111113;--card:#1c1c1f;--fg:#f5f5f4;--muted:#a8a29e;--line:#2e2e33;--btn:#f5f5f4;--btnfg:#111113}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,"Noto Sans Bengali",sans-serif}
main{width:100%;max-width:400px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:28px}
.brand{font-size:14px;color:var(--muted);margin:0 0 6px;overflow-wrap:anywhere}h1{font-size:21px;line-height:1.3;margin:0 0 10px}p{margin:0 0 14px}.bn{color:var(--muted)}.addr{font-size:13px;color:var(--muted);margin:18px 0 0;white-space:pre-line}
form{margin:20px 0 0}button{width:100%;min-height:48px;padding:12px;border:0;border-radius:10px;background:var(--btn);color:var(--btnfg);font:inherit;font-weight:600;cursor:pointer}button.quiet{background:transparent;color:inherit;border:1px solid var(--line)}
button:focus-visible{outline:2px solid currentColor;outline-offset:3px}
</style></head><body><main>${body}</main></body></html>`;

const send = (res: any, status: number, title: string, body: string) => {
	res.setHeader('Cache-Control', 'no-store');
	res.setHeader('X-Robots-Tag', 'noindex');
	// The page's own button posts back to wherever it was opened (mintapp.shop/l/… or here).
	res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
	res.status(status).type('html').send(page(title, body));
};

const gone = (res: any) => send(res, 404, 'Link not found', '<h1>This link doesn’t work</h1><p>It may be typed wrong. Copy it again from the message.</p><p class="bn">লিংকটি কাজ করছে না। মেসেজ থেকে আবার কপি করুন।</p>');

const CODE = /^([a-hj-km-np-z2-9]{8})([1-9])?$/;

type Found = { scope: any; recipient: any; campaign: any; link: number };

const find = async (raw: string): Promise<Found | null> => {
	const m = String(raw || '').toLowerCase().match(CODE);
	if (!m) return null;
	return runUnscoped(async () => {
		const link = Number(m[2] || 0);
		const recipient: any = await CampaignRecipient.findOne({ code: m[1] }).lean();
		if (recipient) return { scope: { organization: recipient.organization, project: recipient.project }, recipient, campaign: link ? await MarketingCampaign.findById(recipient.campaign).lean() : null, link };
		const campaign: any = await MarketingCampaign.findOne({ testCode: m[1] }).lean();
		return campaign ? { scope: { organization: campaign.organization, project: campaign.project }, recipient: null, campaign, link } : null;
	});
};

const businessOf = async (scope: any) => {
	const s: any = await runInScope(scope, () => MarketingSettings.findOne({}, { business: 1 }).lean());
	return { name: s?.business?.name || 'This business', address: s?.business?.address || '', timeZone: s?.business?.timeZone || 'UTC' };
};

const masked = (p: string) => `${p.slice(0, -7).replace(/\d/g, '•')}${p.slice(-7, -3).replace(/\d/g, '•')}${p.slice(-3)}`;

const stopPage = (res: any, b: { name: string; address: string }, phone: string, stopped: boolean, test = false) => {
	const name = esc(b.name);
	const address = b.address ? `<p class="addr">${name}\n${esc(b.address)}</p>` : '';
	const note = test ? '<p class="bn">This is a test message’s link, so nothing changes.</p>' : '';
	return stopped
		? send(res, 200, `Stopped · ${name}`, `<p class="brand">${name}</p><h1>You won’t get more SMS from ${name}</h1><p>Messages about something you order can still come.</p><p class="bn">আপনি আর ${name} থেকে অফারের এসএমএস পাবেন না।</p>${note}<form method="post"><input type="hidden" name="do" value="back"><button class="quiet">I want them after all / আবার পেতে চাই</button></form>${address}`)
		: send(res, 200, `Stop SMS · ${name}`, `<p class="brand">${name}</p><h1>Stop SMS from ${name}?</h1><p>To ${esc(masked(phone))}. You won’t get their offers and news any more.</p><p class="bn">${name} থেকে আর এসএমএস পেতে না চাইলে নিচের বোতামে চাপুন।</p>${note}<form method="post"><input type="hidden" name="do" value="stop"><button>Stop the messages / বন্ধ করুন</button></form>${address}`);
};

router.use(rateLimit({ windowMs: 60_000, max: 120, name: 'sms-links' }));

router.get('/:code', async (req, res) => {
	try {
		const f = await find(req.params.code);
		if (!f) return gone(res);
		if (f.link) {
			const url = f.recipient ? f.campaign?.links?.[f.link - 1]?.url : linksIn(f.campaign?.text || '')[f.link - 1];
			if (!url || !/^https?:\/\//i.test(url)) return gone(res);
			res.setHeader('Cache-Control', 'no-store');
			res.setHeader('Referrer-Policy', 'no-referrer-when-downgrade');
			res.redirect(302, url);
			// A preview or a crawler isn't a person who clicked.
			if (f.recipient && req.method === 'GET' && !isBotAgent(req.get('user-agent') || '')) await clicked(f).catch((e: any) => console.error('sms click:', e?.message));
			return;
		}
		const b = await businessOf(f.scope);
		if (!f.recipient) return stopPage(res, b, '+8801•••••000', false, true);
		const c: any = await runInScope(f.scope, () => MarketingContact.findOne({ phone: f.recipient.to }, { sms: 1 }).lean());
		return stopPage(res, b, f.recipient.to, c?.sms?.can === 'off');
	} catch (e: any) {
		console.error('sms link:', e?.message);
		if (!res.headersSent) send(res, 500, 'Try again', '<h1>Something went wrong</h1><p>Try again in a minute.</p>');
	}
});

const clicked = (f: Found) =>
	runInScope(f.scope, async () => {
		const now = new Date();
		const first = await CampaignRecipient.updateOne({ _id: f.recipient._id, clickedAt: { $exists: false } }, { $set: { clickedAt: now } });
		const opened = await CampaignRecipient.updateOne({ _id: f.recipient._id, opened: { $ne: f.link } }, { $push: { opened: f.link } });
		await MarketingCampaign.updateOne(
			{ _id: f.recipient.campaign },
			{ $inc: { 'counts.clicks': 1, ...(first.modifiedCount && { 'counts.clicked': 1 }), [`links.${f.link - 1}.clicks`]: 1, ...(opened.modifiedCount && { [`links.${f.link - 1}.people`]: 1 }) } },
			{ timestamps: false }
		);
		await MarketingContact.updateOne({ _id: f.recipient.contact }, { $set: { lastClickAt: now } }, { timestamps: false });
		await count((await businessOf(f.scope)).timeZone, { clicks: 1, ...(first.modifiedCount && { clicked: 1 }) });
	});

router.post('/:code', express.urlencoded({ extended: false, limit: '2kb' }), async (req, res) => {
	try {
		const f = await find(req.params.code);
		if (!f || f.link) return gone(res);
		const b = await businessOf(f.scope);
		const stop = req.body?.do !== 'back';
		if (!f.recipient) return stopPage(res, b, '+8801•••••000', stop, true);
		await runInScope(f.scope, async () => {
			const now = new Date();
			const to = f.recipient.to;
			const was: any = await MarketingContact.findOne({ phone: to }, { sms: 1 }).lean();
			if (stop) {
				if (was?.sms?.can === 'off') return;
				// Deleted since: kept as a number not to message, out of sight.
				if (was) await MarketingContact.updateOne({ _id: was._id }, { $set: { sms: { can: 'off', at: now, how: 'link' } } });
				else await MarketingContact.create({ phone: to, sms: { can: 'off', at: now, how: 'link' }, mail: { can: 'none' }, deleted: true, source: { how: 'link' } });
				// Counted once per message, however often they change their mind.
				const first = await CampaignRecipient.updateOne({ _id: f.recipient._id, stoppedAt: { $exists: false } }, { $set: { stoppedAt: now } });
				if (first.modifiedCount) {
					await MarketingCampaign.updateOne({ _id: f.recipient.campaign }, { $inc: { 'counts.stopped': 1 } }, { timestamps: false });
					await count(b.timeZone, { stopped: 1 });
				}
			} else if (was?.sms?.can === 'off') await MarketingContact.updateOne({ _id: was._id }, { $set: { sms: { can: 'yes', at: now, how: 'link' } } });
		});
		return stopPage(res, b, f.recipient.to, stop);
	} catch (e: any) {
		console.error('sms stop:', e?.message);
		send(res, 500, 'Try again', '<h1>Something went wrong</h1><p>Nothing changed. Try again in a minute.</p>');
	}
});

export default router;
