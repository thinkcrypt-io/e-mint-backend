import http from 'http';
import https from 'https';
import net from 'net';
import { PRIVATE, isPrivate, lookup } from '../../webExtract/fetch.js';
import { stubOf } from './http.js';

/**
 * One request to an address an owner typed (gateways/own.ts). Only https, only public addresses (checked on the one the
 * connection is made to), no redirects, and no more than 64 KB of answer. It tells apart a request that never left
 * (safe to send again) from one that may have arrived.
 */

const TIMEOUT = () => (process.env.NODE_ENV !== 'production' && Number(process.env.OWN_SMS_TIMEOUT_MS)) || 30_000;
const MAX = 64 * 1024;

export type Asked = { method: 'GET' | 'POST'; url: string; headers: Record<string, string>; body?: string };
export type Answered = { ok: true; status: number; text: string; moved: string } | { ok: false; code: string; left: boolean };

/** Smoke tests answer for it on this computer, at exactly this address — ignored in production. */
const stub = () => stubOf('OWN_SMS_STUB_URL');
export const isStub = (url: URL) => !!stub() && url.origin === stub();

/** Why it can't be a gateway's address, or ''. */
export const addressProblem = async (raw: string): Promise<string> => {
	let u: URL;
	try {
		u = new URL(raw);
	} catch {
		return 'Write the whole web address, starting with https://';
	}
	if (isStub(u)) return '';
	if (u.protocol !== 'https:') return 'The address has to start with https://, so nobody on the way can read your keys';
	if (u.username || u.password) return 'Take the user name and password out of the address and add them as a field';
	const host = u.hostname.replace(/^\[|\]$/g, '');
	const found = net.isIP(host) ? (isPrivate(host) ? PRIVATE : '') : await new Promise<string>(go => lookup(host, { all: true }, (e: any) => go(e ? String(e.code || 'ENOTFOUND') : '')));
	if (found === PRIVATE) return 'This address is inside a private network. Use the one on your SMS company’s API page';
	return found ? `No server answers at ${host}. Check the spelling` : '';
};

export const ask = (a: Asked): Promise<Answered> =>
	new Promise(resolve => {
		const u = new URL(a.url);
		const host = u.hostname.replace(/^\[|\]$/g, '');
		const test = isStub(u);
		if (!test && (u.protocol !== 'https:' || (net.isIP(host) && isPrivate(host)))) return resolve({ ok: false, code: PRIVATE, left: false });
		let settled = false;
		let left = false;
		let req: http.ClientRequest;
		const done = (r: Answered) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			req?.destroy();
			resolve(r);
		};
		// One clock over all of it: a server that drips its answer can't hold up a campaign.
		const timer = setTimeout(() => done({ ok: false, code: 'ETIMEDOUT', left }), TIMEOUT());
		const broke = (e: any) => done({ ok: false, code: String(e?.code || 'ERROR'), left });
		const headers = { 'user-agent': 'Mint-SMS/1.0', accept: '*/*', ...a.headers, ...(a.body !== undefined && { 'content-length': String(Buffer.byteLength(a.body)) }) };
		try {
			req = (test ? http : https).request(u, { method: a.method, headers, agent: false, ...(!test && { lookup: lookup as any }) }, res => {
				const parts: Buffer[] = [];
				let size = 0;
				const end = () => done({ ok: true, status: res.statusCode || 0, text: Buffer.concat(parts).toString('utf8').slice(0, MAX), moved: String(res.headers.location || '') });
				res.on('data', (c: Buffer) => {
					parts.push(c);
					size += c.length;
					if (size > MAX) end();
				});
				res.on('end', end);
				res.on('error', broke);
				res.on('aborted', () => broke({ code: 'ECONNRESET' }));
			});
		} catch (e) {
			return broke(e);
		}
		req.on('socket', s => s.once(test ? 'connect' : 'secureConnect', () => (left = true)));
		req.on('error', broke);
		req.end(a.body);
	});
