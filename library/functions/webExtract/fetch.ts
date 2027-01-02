/**
 * The website reader's fetch (docs/web-extraction W4, W9). Follows redirects itself, stops a download at a size, gives
 * the time to the first byte, and says in words why something failed.
 *
 * Only public addresses: the check runs on the address the connection is made to (`lookup`), so a name that answers
 * differently the second time can't point it at the private network.
 */
import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';
import zlib from 'zlib';

export const USER_AGENT = 'MintWebReader/1.0 (+https://mintapp.site)';

const blocked = new net.BlockList();
for (const [ip, bits] of [
	['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
	['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as [string, number][])
	blocked.addSubnet(ip, bits, 'ipv4');
for (const [ip, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as [string, number][])
	blocked.addSubnet(ip, bits, 'ipv6');

export const isPrivate = (ip: string): boolean => {
	if (net.isIPv4(ip)) return blocked.check(ip, 'ipv4');
	// An IPv4 address written as IPv6 (::ffff:127.0.0.1, also ::ffff:7f00:1): BlockList reads the first form as IPv4.
	const mapped = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(ip);
	if (mapped) {
		if (mapped[1]) return isPrivate(mapped[1]);
		const hi = parseInt(mapped[2], 16), lo = parseInt(mapped[3], 16);
		return isPrivate([hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'));
	}
	return !net.isIPv6(ip) || blocked.check(ip, 'ipv6');
};

/** For the tests only: one exact host:port on this machine that may be read, never set on a server. */
const testHost = () => (process.env.NODE_ENV === 'production' ? '' : process.env.WEB_EXTRACT_TEST_HOST || '');

export const PRIVATE = 'EPRIVATE';
/** For http.request: only public addresses, checked on the one the connection is made to. */
export const lookup = (host: string, opts: any, cb: any) => {
	dns.lookup(host, { ...opts, all: true }, (err, list: any) => {
		if (err) return cb(err);
		const open = (list as dns.LookupAddress[]).filter(a => !isPrivate(a.address));
		if (!open.length) return cb(Object.assign(new Error('private address'), { code: PRIVATE }));
		return opts?.all ? cb(null, open) : cb(null, open[0].address, open[0].family);
	});
};

export type Got = {
	ok: true;
	status: number;
	/** The address that answered, after redirects. */
	url: string;
	redirected: boolean;
	headers: http.IncomingHttpHeaders;
	type: string;
	body: Buffer;
	/** The body was longer than `max` and was cut. */
	cut: boolean;
	/** To the first byte of the answer that counted. */
	ms: number;
};
export type Failed = { ok: false; reason: string; code: string; url: string };

const words = (e: any): string => {
	const code = String(e?.code || '');
	if (code === PRIVATE) return 'That address is on a private network. Use a public website address.';
	if (code === 'ETIMEDOUT' || code === 'ESLOW') return 'It took too long to answer.';
	if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'No website answers at that address. Check the spelling.';
	if (code === 'ECONNREFUSED') return 'It refused the connection.';
	if (code === 'ECONNRESET' || code === 'EPIPE') return 'The connection was cut off.';
	if (/CERT|SSL|TLS|SELF_SIGNED|ALTNAME/i.test(code)) return 'Its security certificate isn’t valid.';
	if (code === 'EPROTO') return 'A secure connection (HTTPS) couldn’t be made.';
	if (code === 'ELOOP') return 'It redirects in a circle.';
	return 'It couldn’t be reached.';
};
const fail = (code: string) => Object.assign(new Error(code), { code });

type Options = { max?: number; timeout?: number; accept?: string; /** Return false to leave a redirect unfollowed. */ follow?: (to: string) => boolean };

const once = (url: string, o: Required<Pick<Options, 'max' | 'timeout' | 'accept'>>) =>
	new Promise<Omit<Got, 'ok' | 'url' | 'redirected'>>((resolve, reject) => {
		const u = new URL(url);
		const host = u.hostname.replace(/^\[|\]$/g, '');
		const test = u.host === testHost();
		if (!test && net.isIP(host) && isPrivate(host)) return reject(fail(PRIVATE));
		const started = Date.now();
		let settled = false;
		let req: http.ClientRequest;
		// One clock over the whole answer: a server that drips bytes can't hold the reader.
		const timer = setTimeout(() => done(fail('ESLOW')), o.timeout);
		const done = (e: any, r?: Omit<Got, 'ok' | 'url' | 'redirected'>) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			req?.destroy();
			e ? reject(e) : resolve(r!);
		};
		req = (u.protocol === 'https:' ? https : http).request(
			u,
			{ method: 'GET', ...(!test && { lookup: lookup as any }), headers: { 'user-agent': USER_AGENT, accept: o.accept, 'accept-encoding': 'gzip, deflate, br', 'accept-language': 'en,bn;q=0.8,*;q=0.5' } },
			res => {
				const ms = Date.now() - started;
				const status = res.statusCode || 0;
				const type = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
				const out = (body: Buffer, cut: boolean) => done(null, { status, headers: res.headers, type, body, cut, ms });
				if (status >= 300 && status < 400 && res.headers.location) return out(Buffer.alloc(0), false);
				const enc = String(res.headers['content-encoding'] || '').toLowerCase();
				const unzip = enc === 'br' ? zlib.createBrotliDecompress() : enc === 'gzip' || enc === 'x-gzip' || enc === 'deflate' ? zlib.createUnzip() : null;
				const parts: Buffer[] = [];
				let size = 0;
				const stream: NodeJS.ReadableStream = unzip ? res.pipe(unzip) : res;
				res.on('error', done);
				stream.on('error', done);
				stream.on('data', (c: Buffer) => {
					if (settled) return;
					const room = o.max - size;
					parts.push(c.length > room ? c.subarray(0, room) : c);
					size += Math.min(c.length, room);
					// Measured after unzipping, so a small file that unpacks to gigabytes stops here too.
					if (c.length > room) out(Buffer.concat(parts), true);
				});
				stream.on('end', () => out(Buffer.concat(parts), false));
				res.on('aborted', () => done(fail('ECONNRESET')));
			}
		);
		req.on('error', done);
		req.end();
	});

/** Fetch an address, following up to 6 redirects. Never throws. */
export const get = async (start: string, opts: Options = {}): Promise<Got | Failed> => {
	const o = { max: opts.max || 3_000_000, timeout: opts.timeout || 20_000, accept: opts.accept || 'text/html,application/xhtml+xml,*/*;q=0.5' };
	let url = start;
	const seen = new Set<string>();
	try {
		for (let hop = 0; hop < 7; hop++) {
			if (seen.has(url)) throw fail('ELOOP');
			seen.add(url);
			if (!/^https?:$/.test(new URL(url).protocol)) throw fail('EPROTOCOL');
			const r = await once(url, o);
			const to = r.headers.location;
			if (r.status >= 300 && r.status < 400 && to) {
				const next = new URL(to, url);
				next.hash = '';
				// Not followed: the answer is the redirect itself, with where it goes.
				if (opts.follow && !opts.follow(next.toString())) return { ok: true, ...r, url: next.toString(), redirected: true };
				url = next.toString();
				continue;
			}
			return { ok: true, ...r, url, redirected: hop > 0 };
		}
		throw fail('ELOOP');
	} catch (e: any) {
		return { ok: false, reason: words(e), code: String(e?.code || 'ERROR'), url };
	}
};

/** HTML bytes → text, by the header's charset, a BOM, or the page's own <meta charset>. */
export const decodeHtml = (r: { body: Buffer; headers: http.IncomingHttpHeaders }) => {
	const b = r.body;
	const bom = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 'utf-8' : b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : '';
	const header = /charset\s*=\s*"?([\w-]+)/i.exec(String(r.headers['content-type'] || ''))?.[1];
	const meta = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(b.subarray(0, 4096).toString('latin1'))?.[1];
	try {
		return new TextDecoder(bom || header || meta || 'utf-8').decode(b);
	} catch {
		return new TextDecoder('utf-8').decode(b);
	}
};
