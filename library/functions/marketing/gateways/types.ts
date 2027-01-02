import type { Sender } from '../rules.js';

/**
 * An SMS gateway (docs/marketing EMAIL_SMS.md §8): one adapter file each, behind one interface, so adding one never
 * touches campaigns. An adapter never logs a request (it carries the key) and says how sure it is of the outcome.
 */

export type GatewayField = { key: string; label: string; secret: boolean; helper: string; placeholder?: string };

/** `report`: where the gateway says what became of it. `validFor`: seconds after which it's better not sent at all (the sending hours are over). */
export type SmsMessage = { to: string; text: string; report?: string; validFor?: number };

export type Conn = { keys: Record<string, string> };

/**
 * What came of a batch:
 *   sent      the gateway took it (not the same as delivered)
 *   refused   it said no to all of it — nobody got one. `fix`: the owner has to do something first (the campaign pauses).
 *             `number`: it's about the numbers in it (the batch is split to find which)
 *   unreached the request never got there — safe to try again
 *   unsure    it may have gone out: never sent again by itself (E14)
 * `stopped`: this person told the gateway to stop (they answered STOP), so it refuses anything to them.
 */
export type SendResult = (
	| { state: 'sent'; id: string }
	| { state: 'refused'; message: string; code?: string; fix?: boolean; number?: boolean; stopped?: boolean }
	| { state: 'unreached'; message: string }
	| { state: 'unsure'; message: string }
) & { /** What the owner's own gateway (own.ts) said, word for word but its keys: shown in set-up's test. */ answer?: { status: number; text: string } };

export type Balance = { ok: true; amount: number; currency?: string } | { ok: false; message: string };

/** What became of one SMS after the gateway took it. `fix`: every other one will fail the same way until the owner does something. */
export type Outcome = { state: 'delivered' } | { state: 'undelivered'; message: string; code?: string; fix?: boolean; stopped?: boolean };

/** What someone answered. */
export type Reply = { from: string; says: 'stop' | 'start' | '' };

/** Whether answers reach Mint. `taken`: the number already passes them to another address, which we leave alone unless told to. */
export type Replies = { state: 'on' | 'taken' | 'off'; message?: string };

export type SmsGateway = {
	id: string;
	name: string;
	/** Countries it sends to; '*' = everywhere else. */
	countries: string[];
	/** Can be connected now; the others are listed as "Coming". */
	ready: boolean;
	/** One line in the chooser. */
	summary: string;
	price: { from: number; to: number; currency: string; note: string };
	needs: string;
	links: { signUp: string; help?: string };
	fields: GatewayField[];
	/** The section of the guide on connecting it. */
	guide?: string;
	/** People taken at a time; `seconds`: about how long that takes, for "it ends at". */
	batch: number;
	pace?: (keys: Record<string, string>) => { batch: number; seconds: number };
	/** A typed key as it's kept: a number without its spaces. */
	tidy?: (key: string, value: string) => string;
	senderOf?: (keys: Record<string, string>) => Sender;
	/** Why this sender can't send to a country, or ''. */
	senderProblem?: (keys: Record<string, string>, country: string) => string;
	checkKeys?: (keys: Record<string, string>) => string;
	/** Absent: it isn't asked, and nothing is shown about a balance. */
	balance?: (c: Conn) => Promise<Balance>;
	/** More than its keys makes it what was tested: the request of an owner's own gateway. */
	stamp?: string;
	/** Its "no" doesn't tell us whether it's about one person or the whole account. */
	vague?: boolean;
	/** One request for many people… */
	send?: (c: Conn, messages: SmsMessage[]) => Promise<SendResult>;
	/** …or one each, some side by side. */
	sendOne?: (c: Conn, message: SmsMessage) => Promise<SendResult>;
	/** What one SMS to a country costs on this account, when the gateway says. */
	priceIn?: (c: Conn, country: string) => Promise<{ amount: number; currency: string } | null>;
	/** What became of one it took, so far; null: not known yet. */
	outcomeOf?: (c: Conn, id: string) => Promise<Outcome | null>;
	/** It calls these back: whether the call is really from it, and what it says. */
	hooks?: {
		genuine: (c: Conn, url: string, body: Record<string, any>, headers: Record<string, any>) => boolean;
		outcome: (body: Record<string, any>) => { id: string; outcome: Outcome | null };
		reply: (body: Record<string, any>) => Reply | null;
		/** Asks the gateway to pass answers to `url`; `take`: even when they go somewhere else now. */
		listen: (c: Conn, url: string, take: boolean) => Promise<Replies>;
		/** …and not any more. */
		leave: (c: Conn, url: string) => Promise<void>;
	};
	/** A brand name as sender that only takes Bangla, etc.: why this text would be refused, or ''. */
	textProblem?: (keys: Record<string, string>, text: string) => string;
};
