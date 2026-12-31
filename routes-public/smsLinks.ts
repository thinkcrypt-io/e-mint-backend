import express from 'express';
import { CampaignRecipient, MarketingCampaign, MarketingContact, MarketingSettings } from '../library/models/tenancy/marketing.model.js';
import { runInScope, runUnscoped } from '../library/functions/tenantScope.function.js';
import { rateLimit } from '../library/functions/rateLimit.function.js';
import { isBotAgent } from '../library/functions/botDetect.function.js';
import { CODE } from '../library/functions/marketing/codes.js';
import { count } from '../library/functions/marketing/common.js';
import { linksIn } from '../library/functions/marketing/sms.js';
import { CONFIRM_CODE, askedBy, confirmSignUp, type Asked } from '../library/functions/marketing/signup.js';

/**
 * The links in marketing SMS and emails (docs/marketing/EMAIL_SMS.md E7, §9): /public/l/<code>, reached as mintapp.site/l/<code>.
 *   <8 characters>        that person's stop page. Opening it changes nothing — phones, chat apps and email scanners open
 *                         links by themselves — only its button does, or the inbox's own Unsubscribe button (RFC 8058),
 *                         which posts here without opening it.
 *   <8 characters><n>     link n of the campaign: counted, then on to the address the business wrote.
 *   <8 characters>o       the picture in an email that says it was opened.
 *   <24 characters>       the button in the Sign-up form's email (ES-14): a page that asks once more, for the same reason.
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
.brand{font-size:14px;color:var(--muted);margin:0 0 6px;overflow-wrap:anywhere}h1{font-size:21px;line-height:1.3;margin:0 0 10px;overflow-wrap:anywhere}p{margin:0 0 14px;overflow-wrap:anywhere}.bn{color:var(--muted)}.addr{font-size:13px;color:var(--muted);margin:18px 0 0;white-space:pre-line}
form{margin:20px 0 0}button{width:100%;min-height:48px;padding:12px;border:0;border-radius:10px;background:var(--btn);color:var(--btnfg);font:inherit;font-weight:600;cursor:pointer}button.quiet{background:transparent;color:inherit;border:1px solid var(--line)}
button:focus-visible{outline:2px solid currentColor;outline-offset:3px}
</style></head><body><main>${body}</main></body></html>`;

const send = (res: any, status: number, title: string, body: string) => {
	res.setHeader('Cache-Control', 'no-store');
	res.setHeader('X-Robots-Tag', 'noindex');
	// The page's own button posts back to wherever it was opened (mintapp.site/l/… or here).
	res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
	res.status(status).type('html').send(page(title, body));
};

const gone = (res: any) => send(res, 404, 'Link not found', '<h1>This link doesn’t work</h1><p>It may be typed wrong. Copy it again from the message.</p><p class="bn">লিংকটি কাজ করছে না। মেসেজ থেকে আবার কপি করুন।</p>');

type Found = { scope: any; recipient: any; campaign: any; link: number; mail: boolean };

const find = async (raw: string): Promise<Found | null> => {
	const m = String(raw || '').toLowerCase().match(CODE);
	if (!m) return null;
	return runUnscoped(async () => {
		const link = Number(m[2]) || 0;
		const recipient: any = await CampaignRecipient.findOne({ code: m[1] }).lean();
		if (recipient)
			return {
				scope: { organization: recipient.organization, project: recipient.project },
				recipient,
				campaign: link ? await MarketingCampaign.findById(recipient.campaign, { links: 1 }).lean() : null,
				link,
				mail: recipient.channel === 'email',
			};
		const campaign: any = await MarketingCampaign.findOne({ testCode: m[1] }, { organization: 1, project: 1, text: 1, channel: 1 }).lean();
		return campaign ? { scope: { organization: campaign.organization, project: campaign.project }, recipient: null, campaign, link, mail: campaign.channel === 'email' } : null;
	});
};

const businessOf = async (scope: any) => {
	const s: any = await runInScope(scope, () => MarketingSettings.findOne({}, { business: 1 }).lean());
	return { name: s?.business?.name || 'This business', address: s?.business?.address || '', timeZone: s?.business?.timeZone || 'UTC' };
};

const maskedPhone = (p: string) => `${p.slice(0, -3).replace(/\d/g, '•')}${p.slice(-3)}`;
const maskedMail = (e: string) => e.replace(/^(.)[^@]*/, '$1•••');

const TEST_TO = { sms: '+8801•••••000', mail: 'y•••@example.com' };

/** What each channel's stop page says. */
const WORDS = {
	sms: (name: string) => ({
		title: `Stop SMS · ${name}`,
		ask: `Stop SMS from ${name}?`,
		what: 'You won’t get their offers and news any more.',
		askBn: `${name} থেকে আর এসএমএস পেতে না চাইলে নিচের বোতামে চাপুন।`,
		button: 'Stop the messages / বন্ধ করুন',
		done: `You won’t get more SMS from ${name}`,
		doneBn: `আপনি আর ${name} থেকে অফারের এসএমএস পাবেন না।`,
	}),
	mail: (name: string) => ({
		title: `Unsubscribe · ${name}`,
		ask: `Unsubscribe from ${name}’s emails?`,
		what: 'You won’t get their offers and news any more.',
		askBn: `${name} থেকে আর ইমেইল পেতে না চাইলে নিচের বোতামে চাপুন।`,
		button: 'Unsubscribe / বন্ধ করুন',
		done: `You won’t get more emails from ${name}`,
		doneBn: `আপনি আর ${name} থেকে অফারের ইমেইল পাবেন না।`,
	}),
};

const stopPage = (res: any, f: Found, b: { name: string; address: string }, stopped: boolean) => {
	const name = esc(b.name);
	const w = WORDS[f.mail ? 'mail' : 'sms'](name);
	const to = f.recipient ? (f.mail ? maskedMail(f.recipient.to) : maskedPhone(f.recipient.to)) : TEST_TO[f.mail ? 'mail' : 'sms'];
	const address = b.address ? `<p class="addr">${name}\n${esc(b.address)}</p>` : '';
	const note = f.recipient ? '' : '<p class="bn">This is a test message’s link, so nothing changes.</p>';
	return stopped
		? send(res, 200, `Stopped · ${name}`, `<p class="brand">${name}</p><h1>${w.done}</h1><p>Messages about something you order can still come.</p><p class="bn">${w.doneBn}</p>${note}<form method="post"><input type="hidden" name="do" value="back"><button class="quiet">I want them after all / আবার পেতে চাই</button></form>${address}`)
		: send(res, 200, w.title, `<p class="brand">${name}</p><h1>${w.ask}</h1><p>To ${esc(to)}. ${w.what}</p><p class="bn">${w.askBn}</p>${note}<form method="post"><input type="hidden" name="do" value="stop"><button>${w.button}</button></form>${address}`);
};

/** Gmail and others load the pictures, and press Unsubscribe, for everyone from a few servers of theirs. */
const byInbox = (req: any) => /o$/i.test(req.path) || !!req.body?.['List-Unsubscribe'];
router.use(express.urlencoded({ extended: false, limit: '2kb' }));
router.use(rateLimit({ windowMs: 60_000, max: 120, name: 'sms-links', skip: byInbox }));

/** "Yes, sign me up": the page, and after it's pressed. */
const confirmPage = (res: any, a: Asked | null, done: boolean) => {
	if (!a) return send(res, 404, 'Link not found', '<h1>This link doesn’t work any more</h1><p>Sign up again on the website, and you’ll get a new one.</p><p class="bn">লিংকটি আর কাজ করছে না। ওয়েবসাইটে আবার সাইন আপ করুন।</p>');
	const name = esc(a.business);
	const address = a.address ? `<p class="addr">${name}\n${esc(a.address)}</p>` : '';
	return done
		? send(res, 200, `Signed up · ${name}`, `<p class="brand">${name}</p><h1>You’re on the list</h1><p>Every email has a link to stop.</p><p class="bn">আপনার সাইন আপ সম্পন্ন হয়েছে।</p>${address}`)
		: send(res, 200, `Sign up · ${name}`, `<p class="brand">${name}</p><h1>Get emails from ${name}?</h1><p>To ${esc(maskedMail(a.contact.email))}. You can stop any time.</p><p class="bn">${name} থেকে ইমেইল পেতে নিচের বোতামে চাপুন।</p><form method="post"><button>Yes, sign me up / হ্যাঁ</button></form>${address}`);
};

const DOT = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

router.get('/:code', async (req, res) => {
	try {
		if (CONFIRM_CODE.test(req.params.code.toLowerCase())) {
			const a = await askedBy(req.params.code);
			return confirmPage(res, a, !!a?.done);
		}
		// The picture shows whatever happens; what it says is noted after.
		if (/o$/i.test(req.params.code) && CODE.test(req.params.code.toLowerCase())) {
			res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
			res.type('gif').send(DOT);
			const f = await find(req.params.code);
			if (f?.recipient && f.mail && req.method === 'GET') await runInScope(f.scope, () => opened(f)).catch((e: any) => console.error('email open:', e?.message));
			return;
		}
		const f = await find(req.params.code);
		if (!f) return gone(res);
		if (f.link) {
			const url = f.recipient ? f.campaign?.links?.[f.link - 1]?.url : linksIn(f.campaign?.text || '')[f.link - 1];
			if (!url || !/^https?:\/\//i.test(url)) return gone(res);
			res.setHeader('Cache-Control', 'no-store');
			res.setHeader('Referrer-Policy', 'no-referrer-when-downgrade');
			res.redirect(302, url);
			// A preview or a crawler isn't a person who clicked.
			if (f.recipient && req.method === 'GET' && !isBotAgent(req.get('user-agent') || '')) await clicked(f).catch((e: any) => console.error('marketing click:', e?.message));
			return;
		}
		const b = await businessOf(f.scope);
		return stopPage(res, f, b, !!f.recipient && (await consentOf(f))?.can === 'off');
	} catch (e: any) {
		console.error('marketing link:', e?.message);
		if (!res.headersSent) send(res, 500, 'Try again', '<h1>Something went wrong</h1><p>Try again in a minute.</p>');
	}
});

/** Whoever has that number or address now, and what they said about its messages. */
const whoOf = (f: Found): Promise<any> => MarketingContact.findOne(f.mail ? { email: f.recipient.to } : { phone: f.recipient.to }, { sms: 1, mail: 1 }).lean() as any;
const consentOf = (f: Found) => runInScope(f.scope, async () => (await whoOf(f))?.[f.mail ? 'mail' : 'sms']);

const countDay = async (f: Found, inc: Record<string, number>) => count((await businessOf(f.scope)).timeZone, inc);

/** The first time only: an email's picture loads again each time it's looked at. */
const opened = async (f: Found) => {
	const now = new Date();
	const first = await CampaignRecipient.updateOne({ _id: f.recipient._id, openedAt: { $exists: false } }, { $set: { openedAt: now } });
	if (!first.modifiedCount) return;
	await MarketingCampaign.updateOne({ _id: f.recipient.campaign }, { $inc: { 'counts.opened': 1 } }, { timestamps: false });
	await MarketingContact.updateOne({ _id: f.recipient.contact }, { $set: { lastOpenAt: now } }, { timestamps: false });
	await countDay(f, { opened: 1 });
};

const clicked = (f: Found) =>
	runInScope(f.scope, async () => {
		const now = new Date();
		const first = await CampaignRecipient.updateOne({ _id: f.recipient._id, clickedAt: { $exists: false } }, { $set: { clickedAt: now } });
		const mine = await CampaignRecipient.updateOne({ _id: f.recipient._id, opened: { $ne: f.link } }, { $push: { opened: f.link } });
		await MarketingCampaign.updateOne(
			{ _id: f.recipient.campaign },
			{ $inc: { 'counts.clicks': 1, ...(first.modifiedCount && { 'counts.clicked': 1 }), [`links.${f.link - 1}.clicks`]: 1, ...(mine.modifiedCount && { [`links.${f.link - 1}.people`]: 1 }) } },
			{ timestamps: false }
		);
		await MarketingContact.updateOne({ _id: f.recipient.contact }, { $set: { lastClickAt: now } }, { timestamps: false });
		await countDay(f, f.mail ? { mailClicks: 1, ...(first.modifiedCount && { mailClicked: 1 }) } : { clicks: 1, ...(first.modifiedCount && { clicked: 1 }) });
		// Whoever pressed a link in an email had it open, pictures shown or not.
		if (f.mail) await opened(f);
	});

router.post('/:code', async (req, res) => {
	try {
		if (CONFIRM_CODE.test(req.params.code.toLowerCase())) {
			const a = await askedBy(req.params.code);
			if (a) await confirmSignUp(a);
			return confirmPage(res, a, true);
		}
		const f = await find(req.params.code);
		if (!f || f.link || /o$/i.test(req.params.code)) return gone(res);
		const b = await businessOf(f.scope);
		const inbox = !!req.body?.['List-Unsubscribe'];
		const stop = inbox || req.body?.do !== 'back';
		if (f.recipient) await runInScope(f.scope, () => decide(f, stop, inbox ? 'inbox' : 'link'));
		if (inbox) return res.status(200).type('text').send('Unsubscribed');
		return stopPage(res, f, b, stop);
	} catch (e: any) {
		console.error('marketing stop:', e?.message);
		send(res, 500, 'Try again', '<h1>Something went wrong</h1><p>Nothing changed. Try again in a minute.</p>');
	}
});

const decide = async (f: Found, stop: boolean, how: string) => {
	const now = new Date();
	const key = f.mail ? 'mail' : 'sms';
	const was = await whoOf(f);
	if (!stop) {
		if (was?.[key]?.can === 'off') await MarketingContact.updateOne({ _id: was._id }, { $set: { [key]: { can: 'yes', at: now, how } } });
		return;
	}
	if (was?.[key]?.can === 'off') return;
	const off = { can: 'off', at: now, how };
	// Deleted since: kept as a number or address not to message, out of sight.
	if (was) await MarketingContact.updateOne({ _id: was._id }, { $set: { [key]: off } });
	else await MarketingContact.create({ ...(f.mail ? { email: f.recipient.to } : { phone: f.recipient.to }), sms: { can: 'none' }, mail: { can: 'none' }, [key]: off, deleted: true, source: { how: 'link' } });
	// Counted once per message, however often they change their mind.
	const first = await CampaignRecipient.updateOne({ _id: f.recipient._id, stoppedAt: { $exists: false } }, { $set: { stoppedAt: now } });
	if (!first.modifiedCount) return;
	await MarketingCampaign.updateOne({ _id: f.recipient.campaign }, { $inc: { 'counts.stopped': 1 } }, { timestamps: false });
	await countDay(f, f.mail ? { unsubscribed: 1 } : { stopped: 1 });
};

export default router;
