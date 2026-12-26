/** What Polar and Paddle are asked for and answer with, in one shape (docs/hades-panel HD-24). */

export const GATEWAYS = ['polar', 'paddle'] as const;
export type Gateway = (typeof GATEWAYS)[number];
export const MODES = ['sandbox', 'live'] as const;
export type Mode = (typeof MODES)[number];

export const GATEWAY_NAME: Record<Gateway, string> = { polar: 'Polar', paddle: 'Paddle' };
export const isGateway = (v: any): v is Gateway => GATEWAYS.includes(v);
export const isMode = (v: any): v is Mode => MODES.includes(v);

/** An account's keys, opened. For the server's own calls only. */
export type Account = { mode: Mode; apiKey: string; webhookSecret: string; clientToken: string; products: Record<string, string> };

/** What is being sold. `cents` is the price before tax; `interval` makes it a subscription. */
export type Item = { key: string; name: string; description: string; cents: number; interval: 'month' | 'year' | null };

export type CheckoutInput = { item: Item; ref: string; organization: string; email: string; ip?: string; successUrl: string; backUrl: string; payPage: string };
export type Checkout = { sessionId: string; url: string };

/** One payment that went through. `amount` is on the same basis as the gateway's refunds. */
export type Paid = {
	type: 'paid';
	orderId: string;
	sessionId: string;
	subscriptionId: string;
	customerId: string;
	amount: number;
	currency: string;
	/** The price of what was sold, when the gateway says it (US cents): checked against ours. */
	itemCents: number | null;
	periodEnd: Date | null;
	at: Date;
};

/** Money given back. `cumulative`: `amount` is the total refunded so far, else this refund alone. */
export type Refunded = { type: 'refunded'; orderId: string; refundId: string; amount: number; full: boolean; cumulative: boolean };

/** Where a subscription stands. */
export type Subscription = {
	type: 'subscription';
	subscriptionId: string;
	status: 'active' | 'past_due' | 'paused' | 'ended';
	periodEnd: Date | null;
	ending: boolean;
	at: Date;
};

export type GatewayEvent = Paid | Refunded | Subscription;

/** What connecting an account found or made. */
export type Connected = {
	accountId: string;
	accountName: string;
	webhookId?: string;
	webhookSecret?: string;
	clientToken?: string;
	problems: string[];
};

/** A gateway said no, or didn't answer. `status` is theirs (0 = no answer). */
export class GatewayError extends Error {
	status: number;
	code: string;
	constructor(status: number, message: string, code = '') {
		super(message);
		this.status = status;
		this.code = code;
	}
}

/** The signature on a webhook is wrong, missing or old. */
export class SignatureError extends Error {}

export const date = (v: any): Date | null => {
	const d = v ? new Date(v) : null;
	return d && !Number.isNaN(d.getTime()) ? d : null;
};

/** How far a webhook's timestamp may be from our clock. */
export const TOLERANCE_S = 300;
export const fresh = (seconds: string) => {
	const t = Number(seconds);
	return Number.isFinite(t) && Math.abs(Date.now() / 1000 - t) <= TOLERANCE_S;
};
