/**
 * An SMS gateway (docs/marketing EMAIL_SMS.md §8): one adapter file each, behind one interface, so adding one never
 * touches campaigns. An adapter never logs a request (it carries the key) and says how sure it is of the outcome.
 */

export type GatewayField = { key: string; label: string; secret: boolean; helper: string; placeholder?: string };

export type SmsMessage = { to: string; text: string };

export type Conn = { keys: Record<string, string> };

/**
 * What came of a batch:
 *   sent      the gateway took it (not the same as delivered)
 *   refused   it said no to all of it — nobody got one. `fix`: the owner has to do something first (the campaign pauses).
 *             `number`: it's about the numbers in it (the batch is split to find which)
 *   unreached the request never got there — safe to try again
 *   unsure    it may have gone out: never sent again by itself (E14)
 */
export type SendResult =
	| { state: 'sent'; id: string }
	| { state: 'refused'; message: string; code?: string; fix?: boolean; number?: boolean }
	| { state: 'unreached'; message: string }
	| { state: 'unsure'; message: string };

export type Balance = { ok: true; amount: number } | { ok: false; message: string };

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
	/** People in one request. */
	batch: number;
	checkKeys?: (keys: Record<string, string>) => string;
	balance?: (c: Conn) => Promise<Balance>;
	send?: (c: Conn, messages: SmsMessage[]) => Promise<SendResult>;
	/** A brand name as sender that only takes Bangla, etc.: why this text would be refused, or ''. */
	textProblem?: (keys: Record<string, string>, text: string) => string;
};
