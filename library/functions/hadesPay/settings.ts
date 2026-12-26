import HadesPayments from '../../models/tenancy/hadesPayments.model.js';
import { isSealed, last4, open, seal } from '../../../lib/crypto/secret.js';
import { hadesUrl } from '../hades.function.js';
import * as paddle from './paddle.js';
import * as polar from './polar.js';
import { Account, Connected, GATEWAYS, GATEWAY_NAME, Gateway, GatewayError, MODES, Mode } from './types.js';

/**
 * The super admin's payment settings (docs/hades-panel HD-24): the gateway that takes the money, whether each is on
 * its sandbox or its live account, and the four accounts' keys. Saving a key connects it: the gateway is asked who it
 * belongs to, and the webhook (and Paddle's browser token) are made there, so a key is all there is to paste.
 */

export const client = { polar, paddle };

const KEY = 'hades';
/** Paddle's checkout opens here; Paddle adds ?_ptxn=<transaction>. */
export const payPage = (mode: Mode) => `${hadesUrl()}/pay/${mode}`;
export const webhookPath = (gateway: Gateway, mode: Mode) => `/public/payments/hades/${gateway}/${mode}`;

const SECRETS = GATEWAYS.flatMap(g => MODES.flatMap(m => [`+${g}.${m}.apiKey`, `+${g}.${m}.webhookSecret`])).join(' ');
const load = (): Promise<any> => HadesPayments.findOne({ key: KEY }).select(SECRETS).lean() as any;

const unseal = (value: string, what: string) => {
	if (!value || !isSealed(value)) return '';
	try {
		return open(value);
	} catch (e: any) {
		console.error(`hades payments ${what}:`, e?.message);
		return '';
	}
};

const opened = (doc: any, gateway: Gateway, mode: Mode): Account => {
	const slot = doc?.[gateway]?.[mode] || {};
	return {
		mode,
		apiKey: unseal(slot.apiKey, `${gateway} ${mode} key`),
		webhookSecret: unseal(slot.webhookSecret, `${gateway} ${mode} webhook secret`),
		clientToken: slot.clientToken || '',
		products: slot.products || {},
	};
};

const canSell = (gateway: Gateway, a: Account) => !!a.apiKey && !!a.webhookSecret && (gateway !== 'paddle' || !!a.clientToken);

/** One account with its keys opened: the server's own calls only. */
export const accountOf = async (gateway: Gateway, mode: Mode): Promise<Account> => opened(await load(), gateway, mode);

/** The gateway customers pay with now, or null while none is chosen or the chosen one isn't connected. */
export const selling = async (): Promise<{ gateway: Gateway; mode: Mode; account: Account } | null> => {
	const doc = await load();
	const gateway = doc?.gateway as Gateway | 'none' | undefined;
	if (!gateway || gateway === 'none') return null;
	const mode: Mode = doc[gateway]?.mode || 'sandbox';
	const account = opened(doc, gateway, mode);
	return canSell(gateway, account) ? { gateway, mode, account } : null;
};

export const rememberProduct = (gateway: Gateway, mode: Mode) => (key: string, id: string) =>
	HadesPayments.updateOne({ key: KEY }, { $set: { [`${gateway}.${mode}.products.${key}`]: id } });

/* ------------------------------------------------------- the super admin */

/** What the super admin sees: keys only as their last four characters. */
export const paymentsView = async (origin: string) => {
	const doc = await load();
	const side = (g: Gateway, m: Mode) => {
		const slot = doc?.[g]?.[m] || {};
		const a = opened(doc, g, m);
		return {
			hasKey: !!a.apiKey,
			apiKeyLast4: slot.apiKeyLast4 || '',
			hasWebhook: !!a.webhookSecret,
			hasClientToken: !!a.clientToken,
			accountName: slot.accountName || '',
			problems: slot.problems || [],
			checkedAt: slot.checkedAt || null,
			ready: canSell(g, a),
			webhookUrl: `${origin}${webhookPath(g, m)}`,
		};
	};
	const gateways = Object.fromEntries(
		GATEWAYS.map(g => [g, { mode: (doc?.[g]?.mode || 'sandbox') as Mode, sandbox: side(g, 'sandbox'), live: side(g, 'live'), needs: g === 'polar' ? polar.SCOPES : paddle.PERMISSIONS }])
	) as Record<Gateway, { mode: Mode; sandbox: ReturnType<typeof side>; live: ReturnType<typeof side>; needs: string[] }>;
	const gateway = (doc?.gateway || 'none') as Gateway | 'none';
	return {
		gateway,
		/** Whether customers can pay now. */
		selling: gateway !== 'none' && gateways[gateway][gateways[gateway].mode].ready,
		gateways,
		updatedAt: doc?.updatedAt || null,
	};
};

const write = (set: any, by: any) => HadesPayments.updateOne({ key: KEY }, { $set: { ...set, updatedBy: by } }, { upsert: true, setDefaultsOnInsert: true });

/** Picks the gateway, and which of its accounts (sandbox or live) is used. */
export const chooseGateway = async ({ gateway, polar: p, paddle: d, by }: { gateway?: string; polar?: { mode: Mode }; paddle?: { mode: Mode }; by: any }) => {
	const set: any = {};
	if (gateway) set.gateway = gateway;
	if (p?.mode) set['polar.mode'] = p.mode;
	if (d?.mode) set['paddle.mode'] = d.mode;
	if (Object.keys(set).length) await write(set, by);
};

type Keys = { apiKey?: string; webhookSecret?: string; clientToken?: string };

/**
 * Saves an account's keys and connects it (again, with nothing typed: the Check button). A key the gateway refuses is
 * not saved. A key of another account starts that side over: the old webhook, token and products belong to the old one.
 */
export const connectAccount = async (gateway: Gateway, mode: Mode, typed: Keys, { origin, by }: { origin: string; by: any }) => {
	const doc = await load();
	const slot = doc?.[gateway]?.[mode] || {};
	const saved = opened(doc, gateway, mode);
	const apiKey = typed.apiKey || saved.apiKey;
	if (!apiKey) throw new GatewayError(400, `Paste ${GATEWAY_NAME[gateway]}’s key first.`);

	const setUp = (clientToken: string) =>
		client[gateway].connect({ ...saved, apiKey, clientToken }, { webhookUrl: `${origin}${webhookPath(gateway, mode)}`, payPage: payPage(mode) });
	let found: Connected = await setUp(typed.clientToken || saved.clientToken);
	const moved = !!slot.accountId && slot.accountId !== found.accountId;
	if (moved && gateway === 'paddle' && !typed.clientToken && saved.clientToken) found = await setUp('');

	const at = `${gateway}.${mode}`;
	const webhookSecret = typed.webhookSecret || found.webhookSecret || (moved ? '' : saved.webhookSecret);
	const clientToken = typed.clientToken || found.clientToken || (moved ? '' : saved.clientToken);
	await write(
		{
			[`${at}.apiKey`]: seal(apiKey),
			[`${at}.apiKeyLast4`]: last4(apiKey),
			[`${at}.webhookSecret`]: webhookSecret ? seal(webhookSecret) : '',
			[`${at}.webhookId`]: found.webhookId || (moved ? '' : slot.webhookId || ''),
			[`${at}.clientToken`]: clientToken,
			[`${at}.accountId`]: found.accountId,
			[`${at}.accountName`]: found.accountName,
			[`${at}.problems`]: found.problems,
			[`${at}.checkedAt`]: new Date(),
			...(moved && { [`${at}.products`]: {} }),
		},
		by
	);
};

/** Forgets an account's keys. Its webhook at the gateway stays there and is refused from now on. */
export const forgetAccount = async (gateway: Gateway, mode: Mode, by: any) =>
	write({ [`${gateway}.${mode}`]: {} }, by);
