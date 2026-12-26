import crypto from 'crypto';
import { isIP } from 'net';
import { Account, Checkout, CheckoutInput, Connected, GatewayError, GatewayEvent, Item, Paid, SignatureError, date, fresh } from './types.js';

/**
 * Polar (polar.sh) for Hades's own sales, over its HTTP API (version 2026-10), no SDK. The buyer pays on Polar's
 * hosted page. Polar only sells products from its catalogue, so one is made the first time a pack or plan is bought
 * and remembered; the price is sent with each checkout, so a price changed on Plans & fees needs nothing at Polar.
 *
 * Sandbox: sandbox-api.polar.sh, a separate account with its own token (https://polar.sh/docs/integrate/sandbox).
 */

const VERSION = '2026-10';
// The env override is for the smoke test's stand-in only.
const base = (mode: string) => process.env.HADES_POLAR_API || (mode === 'live' ? 'https://api.polar.sh' : 'https://sandbox-api.polar.sh');

export const EVENTS = ['order.paid', 'order.refunded', 'subscription.updated', 'subscription.revoked'];
export const SCOPES = ['organizations:read', 'products:write', 'checkouts:write', 'orders:read', 'webhooks:write', 'customer_sessions:write'];

const said = (json: any): string => {
	const d = json?.detail ?? json?.error_description ?? json?.error;
	if (Array.isArray(d)) return d.map((x: any) => `${(x?.loc || []).slice(1).join('.')}: ${x?.msg}`).join('; ');
	return typeof d === 'string' ? d : '';
};

const call = async (a: Pick<Account, 'mode' | 'apiKey'>, method: string, path: string, body?: any): Promise<any> => {
	let res: Response;
	try {
		res = await fetch(`${base(a.mode)}${path}`, {
			method,
			headers: { Authorization: `Bearer ${a.apiKey}`, 'Polar-Version': VERSION, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
			body: body && JSON.stringify(body),
			signal: AbortSignal.timeout(20_000),
		});
	} catch {
		throw new GatewayError(0, 'Polar didn’t answer. Try again in a moment.');
	}
	const json: any = await res.json().catch(() => null);
	if (!res.ok) throw new GatewayError(res.status, `Polar answered ${res.status}${said(json) ? `: ${said(json)}` : ''}`, String(json?.error || json?.type || ''));
	return json;
};

/* ------------------------------------------------------------ connecting */

const refused = (e: any) => e instanceof GatewayError && (e.status === 401 || e.status === 403);

/** Checks the token, and makes (or picks up) the webhook at `webhookUrl`. What's missing comes back in words. */
export const connect = async (a: Account, { webhookUrl }: { webhookUrl: string; payPage: string }): Promise<Connected> => {
	let org: any;
	try {
		org = (await call(a, 'GET', '/v1/organizations/?limit=1'))?.items?.[0];
	} catch (e: any) {
		if (e instanceof GatewayError && e.status === 401)
			throw new GatewayError(401, `Polar refused this token. ${a.mode === 'live' ? 'A sandbox token doesn’t work on the live account.' : 'The sandbox needs its own token, from sandbox.polar.sh.'}`);
		if (refused(e)) throw new GatewayError(403, 'This Polar token is missing the organizations:read scope.');
		throw e;
	}
	if (!org) throw new GatewayError(404, 'This Polar token has no organization. Make it in the organization’s settings.');
	const out: Connected = { accountId: String(org.id), accountName: String(org.name || org.slug || ''), problems: [] };

	// Reading needs either the :read or the :write scope, so this finds a token made without them.
	for (const [path, scope] of [
		['/v1/products/?limit=1', 'products:write'],
		['/v1/checkouts/?limit=1', 'checkouts:write'],
		['/v1/orders/?limit=1', 'orders:read'],
	])
		await call(a, 'GET', path).catch(e => {
			if (!refused(e)) throw e;
			out.problems.push(`The token is missing the ${scope} scope. Make a new one with it.`);
		});

	try {
		const hooks: any[] = (await call(a, 'GET', '/v1/webhooks/endpoints?limit=100'))?.items || [];
		const mine = hooks.find(h => h.url === webhookUrl);
		const hook = mine
			? await call(a, 'PATCH', `/v1/webhooks/endpoints/${mine.id}`, { events: EVENTS, format: 'raw', api_version: VERSION, enabled: true })
			: await call(a, 'POST', '/v1/webhooks/endpoints', { url: webhookUrl, name: 'Hades', format: 'raw', events: EVENTS, api_version: VERSION });
		out.webhookId = String(hook.id);
		out.webhookSecret = String(hook.secret || mine?.secret || '');
	} catch (e: any) {
		out.problems.push(refused(e) ? 'The token is missing the webhooks:write scope, so the webhook wasn’t set up.' : `The webhook wasn’t set up. ${e.message}`);
	}
	return out;
};

/* --------------------------------------------------------------- selling */

const productKey = (item: Item) => crypto.createHash('sha1').update([item.key, item.interval || 'once', item.name].join('|')).digest('hex').slice(0, 20);

const price = (item: Item) => [{ amount_type: 'fixed', price_amount: item.cents, price_currency: 'usd' }];

const makeProduct = async (a: Account, item: Item) => {
	const p = await call(a, 'POST', '/v1/products/', {
		name: item.name.slice(0, 64),
		description: item.description || null,
		visibility: 'private',
		recurring_interval: item.interval,
		prices: price(item),
		metadata: { hades: item.key.slice(0, 500) },
	});
	return String(p.id);
};

/** Opens a checkout. `remember` keeps the id of a product made on the way. */
export const checkout = async (a: Account, c: CheckoutInput, remember: (key: string, id: string) => Promise<any>): Promise<Checkout> => {
	const key = productKey(c.item);
	const open = (id: string, email = c.email): Promise<any> =>
		call(a, 'POST', '/v1/checkouts/', {
			products: [id],
			prices: { [id]: price(c.item) },
			currency: 'usd',
			external_customer_id: c.organization,
			customer_email: email || undefined,
			customer_ip_address: c.ip && isIP(c.ip) ? c.ip : undefined,
			allow_discount_codes: false,
			allow_trial: false,
			success_url: c.successUrl,
			return_url: c.backUrl,
			metadata: { ref: c.ref },
		}).catch((e: any) => {
			// Polar turns down addresses at domains that take no mail; the buyer types theirs on the page instead.
			if (email && e instanceof GatewayError && e.status === 422 && /customer_email/.test(e.message)) return open(id, '');
			throw e;
		});
	const remade = async () => {
		const id = await makeProduct(a, c.item);
		await remember(key, id);
		return open(id);
	};
	const known = a.products[key];
	const s = known
		? await open(known).catch((e: any) => {
				// The product was archived or deleted at Polar: make it again.
				if (e instanceof GatewayError && e.status === 422 && /product/i.test(e.message)) return remade();
				throw e;
			})
		: await remade();
	return { sessionId: String(s.id), url: String(s.url) };
};

/** The customer's own page at Polar: receipts, cards, cancelling. */
export const portal = async (a: Account, { customerId, backUrl }: { customerId: string; subscriptionId: string; backUrl: string }) =>
	String((await call(a, 'POST', '/v1/customer-sessions/', { customer_id: customerId, return_url: backUrl })).customer_portal_url);

/* ----------------------------------------------------- what Polar tells us */

const paid = (o: any): Paid => ({
	type: 'paid',
	orderId: String(o.id),
	sessionId: String(o.checkout_id || ''),
	subscriptionId: String(o.subscription_id || ''),
	customerId: String(o.customer_id || ''),
	// Before tax, as refunded_amount is.
	amount: Number(o.net_amount || 0),
	currency: String(o.currency || '').toUpperCase(),
	// Polar prices the checkout from what the server sent; a buyer can't change it.
	itemCents: null,
	periodEnd: date(o.subscription?.current_period_end),
	at: date(o.created_at) || new Date(),
});

/** Asks Polar whether a checkout was paid, for when its webhook hasn't come yet. */
export const lookUp = async (a: Account, sessionId: string): Promise<Paid | null> => {
	const o = (await call(a, 'GET', `/v1/orders/?checkout_id=${encodeURIComponent(sessionId)}&limit=1`))?.items?.[0];
	return o?.paid ? paid(o) : null;
};

const same = (a: string, b: string) => {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/**
 * Standard Webhooks: HMAC-SHA256 of `id.timestamp.body`, base64. Secrets made since 8 Sep 2026 are base64 after
 * `whsec_`; older ones are used whole, as text. Both are tried, as Polar's own SDK does.
 */
export const verify = (secret: string, headers: any, raw: Buffer) => {
	const id = String(headers['webhook-id'] || '');
	const ts = String(headers['webhook-timestamp'] || '');
	const given = String(headers['webhook-signature'] || '');
	if (!secret || !id || !given || !raw || !fresh(ts)) throw new SignatureError('Bad signature');
	const signed = Buffer.concat([Buffer.from(`${id}.${ts}.`), raw]);
	const wanted = [Buffer.from(secret.replace(/^whsec_/, ''), 'base64'), Buffer.from(secret, 'utf8')]
		.filter(k => k.length)
		.map(k => crypto.createHmac('sha256', k).update(signed).digest('base64'));
	const ok = given
		.split(' ')
		.filter(s => s.startsWith('v1,'))
		.some(s => wanted.some(w => same(s.slice(3), w)));
	if (!ok) throw new SignatureError('Bad signature');
};

const STATUS: Record<string, 'active' | 'past_due' | 'paused' | 'ended'> = {
	active: 'active',
	trialing: 'active',
	past_due: 'past_due',
	paused: 'paused',
	canceled: 'ended',
	unpaid: 'ended',
	incomplete_expired: 'ended',
	trial_ended: 'ended',
};

export const read = (body: any): GatewayEvent | null => {
	const d = body?.data;
	if (!d?.id) return null;
	switch (body.type) {
		case 'order.paid':
			return paid(d);
		case 'order.refunded': {
			const amount = Number(d.refunded_amount || 0);
			return { type: 'refunded', orderId: String(d.id), refundId: `total-${amount}`, amount, full: d.status === 'refunded', cumulative: true };
		}
		case 'subscription.updated':
		case 'subscription.revoked': {
			const status = body.type === 'subscription.revoked' ? 'ended' : STATUS[d.status];
			if (!status) return null;
			return {
				type: 'subscription',
				subscriptionId: String(d.id),
				status,
				periodEnd: date(d.current_period_end),
				ending: !!d.cancel_at_period_end,
				at: date(body.timestamp) || new Date(),
			};
		}
		default:
			return null;
	}
};
