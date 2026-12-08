import net from 'net';
import crypto from 'crypto';

/**
 * Asks a domain's mail server whether a mailbox exists, without sending
 * anything: connect on port 25, EHLO, MAIL FROM, RCPT TO <address>, then
 * RCPT TO a made-up address on the same domain (catch-all test), QUIT.
 * No DATA is ever sent.
 *
 * The answer to RCPT TO is the signal: 250 = accepted, 550/551/553 with a
 * "no such user" meaning = doesn't exist, 4xx = try later (greylisting).
 * A server that accepts the made-up address too is a catch-all, and its
 * "yes" means nothing.
 *
 * EMAIL_PROBE_HELO / EMAIL_PROBE_FROM set the name the probe introduces
 * itself with; a HELO matching the server's reverse DNS gets fewer refusals.
 */

export type ProbeOutcome =
	| { kind: 'exists'; host: string; reply: string }
	| { kind: 'missing'; host: string; reply: string }
	| { kind: 'catch-all'; host: string; reply: string }
	| { kind: 'unknown'; host?: string; reply: string };

const HELO = process.env.EMAIL_PROBE_HELO || 'mintapp.shop';
const FROM = process.env.EMAIL_PROBE_FROM || `verify@${HELO}`;
const TIMEOUT_MS = 8_000;

type Reply = { code: number; text: string };

/** One SMTP conversation; `send` writes a line and resolves with the server's (possibly multi-line) reply. */
const session = (host: string) =>
	new Promise<{ send: (line?: string) => Promise<Reply>; close: () => void }>((resolve, reject) => {
		const socket = net.connect({ host, port: 25 });
		socket.setTimeout(TIMEOUT_MS);
		let buffer = '';
		let waiting: ((r: Reply) => void) | null = null;
		let failed: ((e: Error) => void) | null = reject;

		const tryReply = () => {
			// A reply ends with a line "NNN text" (a space, not a dash, after the code).
			const lines = buffer.split('\r\n');
			const end = lines.findIndex(l => /^\d{3} /.test(l) || /^\d{3}$/.test(l));
			if (end < 0 || !waiting) return;
			const reply = lines.slice(0, end + 1);
			buffer = lines.slice(end + 1).join('\r\n');
			const code = parseInt(reply[end].slice(0, 3), 10);
			const text = reply.map(l => l.slice(4)).join(' ').trim();
			const w = waiting;
			waiting = null;
			w({ code, text });
		};

		const fail = (e: Error) => {
			socket.destroy();
			if (failed) failed(e);
			failed = null;
		};

		socket.on('data', d => {
			buffer += d.toString('utf8');
			tryReply();
		});
		socket.on('timeout', () => fail(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })));
		socket.on('error', e => fail(e));
		socket.on('close', () => fail(Object.assign(new Error('connection closed'), { code: 'ECLOSED' })));

		const send = (line?: string) =>
			new Promise<Reply>((res, rej) => {
				waiting = res;
				failed = rej;
				if (line !== undefined) socket.write(`${line}\r\n`);
				tryReply();
			});

		socket.once('connect', () =>
			resolve({
				send,
				close: () => {
					failed = null;
					socket.end('QUIT\r\n');
					setTimeout(() => socket.destroy(), 500);
				},
			})
		);
	});

/** A 5xx that means "no such mailbox", as opposed to "we don't take mail from you". */
const isNoSuchUser = (r: Reply) =>
	[550, 551, 553].includes(r.code) &&
	(/\b5\.1\.[0-9]\b/.test(r.text) || /user|mailbox|recipient|address|does not exist|doesn'?t exist|unknown|no such|not found|invalid/i.test(r.text)) &&
	!/\b5\.7\.\d\b|block|spam|policy|reputation|denied|blacklist|blocklist|spamhaus|rbl/i.test(r.text);

const short = (r: Reply) => `${r.code} ${r.text}`.slice(0, 200);

/** Probes `email` at `hosts` (MX hosts, best first); tries the next host only when one can't be reached. */
export const probeMailbox = async (email: string, domain: string, hosts: string[]): Promise<ProbeOutcome> => {
	let lastError = 'no mail server to ask';
	for (const host of hosts.slice(0, 2)) {
		let s: Awaited<ReturnType<typeof session>> | null = null;
		try {
			s = await session(host);
			const greeting = await s.send();
			if (greeting.code !== 220) return { kind: 'unknown', host, reply: `The server refused the connection: ${short(greeting)}` };
			let hello = await s.send(`EHLO ${HELO}`);
			if (hello.code !== 250) hello = await s.send(`HELO ${HELO}`);
			if (hello.code !== 250) return { kind: 'unknown', host, reply: `The server refused our greeting: ${short(hello)}` };
			const from = await s.send(`MAIL FROM:<${FROM}>`);
			if (from.code !== 250) return { kind: 'unknown', host, reply: `The server refused the probe: ${short(from)}` };

			const rcpt = await s.send(`RCPT TO:<${email}>`);
			if (rcpt.code >= 400 && rcpt.code < 500) return { kind: 'unknown', host, reply: `The server said try later (greylisting): ${short(rcpt)}` };
			if (rcpt.code >= 500) {
				if (isNoSuchUser(rcpt)) return { kind: 'missing', host, reply: short(rcpt) };
				return { kind: 'unknown', host, reply: `The server refused the probe, not the address: ${short(rcpt)}` };
			}
			if (rcpt.code !== 250 && rcpt.code !== 251) return { kind: 'unknown', host, reply: short(rcpt) };

			// Catch-all test: an address that can't exist.
			const fake = `zz${crypto.randomBytes(6).toString('hex')}@${domain}`;
			const other = await s.send(`RCPT TO:<${fake}>`);
			if (other.code === 250 || other.code === 251) return { kind: 'catch-all', host, reply: short(rcpt) };
			return { kind: 'exists', host, reply: short(rcpt) };
		} catch (e: any) {
			lastError =
				e?.code === 'ETIMEDOUT'
					? `${host} didn’t answer on port 25 — the network may block it.`
					: e?.code === 'ECONNREFUSED'
						? `${host} refused the connection on port 25.`
						: `Couldn’t talk to ${host} (${e?.code || e?.message}).`;
		} finally {
			s?.close();
		}
	}
	return { kind: 'unknown', reply: lastError };
};

/** Recent answers per address, so re-checking doesn't knock on the same server again. 10 minutes. */
const cache = new Map<string, { at: number; outcome: ProbeOutcome }>();
/** At most this many probes a minute from this server, to keep its IP off blocklists. */
const PER_MINUTE = 20;
let stamps: number[] = [];

export const probeMailboxCached = async (email: string, domain: string, hosts: string[]): Promise<ProbeOutcome & { cached?: boolean }> => {
	const key = email.toLowerCase();
	const hit = cache.get(key);
	if (hit && Date.now() - hit.at < 10 * 60_000) return { ...hit.outcome, cached: true };
	stamps = stamps.filter(t => Date.now() - t < 60_000);
	if (stamps.length >= PER_MINUTE) return { kind: 'unknown', reply: 'Too many mailbox checks this minute. Wait a moment and try again.' };
	stamps.push(Date.now());
	const outcome = await probeMailbox(email, domain, hosts);
	if (outcome.kind !== 'unknown') cache.set(key, { at: Date.now(), outcome });
	if (cache.size > 500) cache.delete(cache.keys().next().value as string);
	return outcome;
};
