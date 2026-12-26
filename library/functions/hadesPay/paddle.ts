import crypto from 'crypto';
import { Account, Checkout, CheckoutInput, Connected, GatewayError, GatewayEvent, Paid, SignatureError, date, fresh } from './types.js';

/**
 * Paddle Billing (paddle.com) for Hades's own sales, over its HTTP API (version 1), no SDK. The server makes a
 * transaction with its own price (nothing is kept in Paddle's catalogue); the buyer pays it in Paddle's checkout,
 * which Paddle.js opens on the Hades panel's /pay/<mode> page.
 *
 * Sandbox: sandbox-api.paddle.com, a separate account with its own key (https://developer.paddle.com/sdks/sandbox).
 */

const base = (mode: string) => process.env.HADES_PADDLE_API || (mode === 'live' ? 'https://api.paddle.com' : 'https://sandbox-api.paddle.com');

export const EVENTS = ['transaction.completed', 'adjustment.created', 'adjustment.updated', 'subscription.updated', 'subscription.canceled', 'subscription.past_due'];
export const PERMISSIONS = [
	'transaction.write',
	'transaction.read',
	'notification_setting.write',
	'notification_setting.read',
	'client_token.write',
	'client_token.read',
	'checkout_settings.write',
	'checkout_settings.read',
	'checkout_domain.read',
	'customer_portal_session.write',
];

const call = async (a: Pick<Account, 'mode' | 'apiKey'>, method: string, path: string, body?: any): Promise<any> => {
	let res: Response;
	try {
		res = await fetch(`${base(a.mode)}${path}`, {
			method,
			headers: { Authorization: `Bearer ${a.apiKey}`, 'Paddle-Version': '1', Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
			body: body && JSON.stringify(body),
			signal: AbortSignal.timeout(20_000),
		});
	} catch {
		throw new GatewayError(0, 'Paddle didn’t answer. Try again in a moment.');
	}
	const json: any = await res.json().catch(() => null);
	if (!res.ok) throw new GatewayError(res.status, `Paddle answered ${res.status}${json?.error?.detail ? `: ${json.error.detail}` : ''}`, String(json?.error?.code || ''));
	return json?.data;
};

/* ------------------------------------------------------------ connecting */

/**
 * Checks the key, then makes (or picks up) what a sale needs: the webhook at `webhookUrl`, a client-side token, and
 * the account's default payment link when it has none. What's missing comes back in words.
 */
export const connect = async (a: Account, { webhookUrl, payPage }: { webhookUrl: string; payPage: string }): Promise<Connected> => {
	const wrong = `Paddle refused this key. ${a.mode === 'live' ? 'A sandbox key doesn’t work on the live account.' : 'The sandbox needs its own key, from sandbox-vendors.paddle.com.'}`;
	const root = await call(a, 'GET', '/').catch((e: any) => {
		if (e instanceof GatewayError && (e.status === 401 || e.status === 403)) throw new GatewayError(e.status, wrong);
		throw e;
	});
	const who = root?.caller;
	if (!who?.account) throw new GatewayError(401, wrong);
	const out: Connected = { accountId: String(who.account.id), accountName: String(who.account.name || ''), problems: [] };

	const has = new Set<string>(who.permissions || []);
	const missing = PERMISSIONS.filter(p => !has.has(p));
	if (missing.length) out.problems.push(`The key is missing ${missing.length === 1 ? 'a permission' : 'permissions'}: ${missing.join(', ')}. Add ${missing.length === 1 ? 'it' : 'them'} to the key in Paddle.`);

	try {
		const hooks: any[] = (await call(a, 'GET', '/notification-settings?per_page=200')) || [];
		const mine = hooks.find(h => h.type === 'url' && h.destination === webhookUrl);
		const hook = mine
			? await call(a, 'PATCH', `/notification-settings/${mine.id}`, { subscribed_events: EVENTS, active: true })
			: await call(a, 'POST', '/notification-settings', { description: 'Hades', type: 'url', destination: webhookUrl, api_version: 1, subscribed_events: EVENTS });
		out.webhookId = String(hook.id);
		out.webhookSecret = String(hook.endpoint_secret_key || mine?.endpoint_secret_key || '');
	} catch (e: any) {
		if (!missing.some(p => p.startsWith('notification_setting'))) out.problems.push(`The webhook wasn’t set up. ${e.message}`);
	}

	if (!a.clientToken)
		try {
			out.clientToken = String((await call(a, 'POST', '/client-tokens', { name: 'Hades checkout', description: 'Opens the checkout on the Hades panel’s payment page.' })).token);
		} catch (e: any) {
			if (!missing.includes('client_token.write')) out.problems.push(`The client-side token wasn’t made. ${e.message}`);
		}

	// On the live account Paddle only opens a checkout on a website it has approved.
	const host = new URL(payPage).hostname;
	const unapproved = `Paddle hasn’t approved ${host} yet. Add it in Paddle under Checkout → Website approval, then check again.`;
	if (a.mode === 'live' && !missing.includes('checkout_domain.read'))
		try {
			const domains: any[] = (await call(a, 'GET', `/checkout-domains?domain=${encodeURIComponent(host)}`)) || [];
			if (!domains.some(d => d.domain === host && d.status === 'approved')) out.problems.push(unapproved);
		} catch (e: any) {
			out.problems.push(`Couldn’t check whether Paddle approved ${host}. ${e.message}`);
		}

	// Paddle makes no transaction at all until the account has a default payment link. One already set is left alone.
	try {
		if (!(await call(a, 'GET', '/settings/checkout-url'))?.default_url) await call(a, 'PATCH', '/settings/checkout-url', { default_url: payPage });
	} catch (e: any) {
		if (e?.code === 'checkout_url_domain_not_approved') {
			if (!out.problems.includes(unapproved)) out.problems.push(unapproved);
		} else if (!missing.some(p => p.startsWith('checkout_settings'))) out.problems.push(`The default payment link wasn’t set. ${e.message}`);
	}
	return out;
};

/* --------------------------------------------------------------- selling */

export const checkout = async (a: Account, c: CheckoutInput): Promise<Checkout> => {
	const t = await call(a, 'POST', '/transactions', {
		items: [
			{
				quantity: 1,
				price: {
					name: c.item.name.slice(0, 150),
					description: c.item.key.slice(0, 500),
					unit_price: { amount: String(c.item.cents), currency_code: 'USD' },
					billing_cycle: c.item.interval ? { interval: c.item.interval, frequency: 1 } : null,
					quantity: { minimum: 1, maximum: 1 },
					product: { name: c.item.name.slice(0, 200), description: c.item.description || null, tax_category: 'saas' },
				},
			},
		],
		collection_mode: 'automatic',
		custom_data: { ref: c.ref, organization: c.organization },
		checkout: { url: c.payPage },
	});
	if (!t?.checkout?.url) throw new GatewayError(502, 'Paddle made the transaction without a checkout link.');
	return { sessionId: String(t.id), url: String(t.checkout.url) };
};

/** The customer's own page at Paddle: receipts, cards, cancelling. */
export const portal = async (a: Account, { customerId, subscriptionId }: { customerId: string; subscriptionId: string; backUrl: string }) => {
	const s = await call(a, 'POST', `/customers/${encodeURIComponent(customerId)}/portal-sessions`, subscriptionId ? { subscription_ids: [subscriptionId] } : {});
	return String(s.urls.general.overview);
};

/* ---------------------------------------------------- what Paddle tells us */

const paid = (t: any): Paid => {
	const totals = t.details?.totals || {};
	const p = t.items?.[0]?.price;
	return {
		type: 'paid',
		orderId: String(t.id),
		sessionId: String(t.id),
		subscriptionId: String(t.subscription_id || ''),
		customerId: String(t.customer_id || ''),
		// With tax, as an adjustment's total is.
		amount: Number(totals.total || 0),
		currency: String(t.currency_code || '').toUpperCase(),
		// The buyer's browser holds a token that can touch a checkout, so what was sold is checked against ours.
		itemCents: p?.unit_price?.currency_code === 'USD' ? Number(p.unit_price.amount) : -1,
		periodEnd: date(t.billing_period?.ends_at),
		at: date(t.billed_at) || date(t.created_at) || new Date(),
	};
};

/** Asks Paddle whether a transaction was paid, for when its webhook hasn't come yet. */
export const lookUp = async (a: Account, sessionId: string): Promise<Paid | null> => {
	const t = await call(a, 'GET', `/transactions/${encodeURIComponent(sessionId)}`);
	return t?.status === 'completed' ? paid(t) : null;
};

/** `Paddle-Signature: ts=…;h1=…` — HMAC-SHA256 of `ts:body`, hex. More than one h1 while a secret is rotated. */
export const verify = (secret: string, headers: any, raw: Buffer) => {
	const parts = String(headers['paddle-signature'] || '')
		.split(';')
		.map(p => p.split('='));
	const ts = parts.find(p => p[0] === 'ts')?.[1] || '';
	if (!secret || !raw || !fresh(ts)) throw new SignatureError('Bad signature');
	const want = crypto.createHmac('sha256', secret).update(Buffer.concat([Buffer.from(`${ts}:`), raw])).digest();
	const ok = parts
		.filter(p => p[0] === 'h1' && /^[0-9a-f]{64}$/i.test(p[1] || ''))
		.some(p => crypto.timingSafeEqual(Buffer.from(p[1], 'hex'), want));
	if (!ok) throw new SignatureError('Bad signature');
};

const STATUS: Record<string, 'active' | 'past_due' | 'paused' | 'ended'> = {
	active: 'active',
	trialing: 'active',
	past_due: 'past_due',
	paused: 'paused',
	canceled: 'ended',
};

export const read = (body: any): GatewayEvent | null => {
	const d = body?.data;
	if (!d?.id) return null;
	switch (body.event_type) {
		case 'transaction.completed':
			return paid(d);
		case 'adjustment.created':
		case 'adjustment.updated':
			// A refund waits for Paddle's approval; only an approved one gives money back.
			if (!['refund', 'chargeback'].includes(d.action) || d.status !== 'approved') return null;
			return { type: 'refunded', orderId: String(d.transaction_id), refundId: String(d.id), amount: Number(d.totals?.total || 0), full: d.type === 'full', cumulative: false };
		case 'subscription.updated':
		case 'subscription.canceled':
		case 'subscription.past_due': {
			const status = STATUS[d.status];
			if (!status) return null;
			return {
				type: 'subscription',
				subscriptionId: String(d.id),
				status,
				periodEnd: date(d.current_billing_period?.ends_at),
				ending: d.scheduled_change?.action === 'cancel',
				at: date(body.occurred_at) || new Date(),
			};
		}
		default:
			return null;
	}
};
