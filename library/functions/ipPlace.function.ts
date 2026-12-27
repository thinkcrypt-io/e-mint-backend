import fs from 'fs';
import { createRequire } from 'module';
import net from 'net';
import path from 'path';

/**
 * Where an IP address is (city, region, country), from geoip-lite's data files. Importing geoip-lite itself reads all
 * of them into memory (150 MB, a third of the web server's) for the few lookups we make, so this finds the row on disk
 * instead: about 25 small reads per lookup, and nothing kept. Never throws: null when it isn't known.
 */
type Place = { city: string; region: string; country: string };

const require = createRequire(path.join(process.cwd(), 'package.json'));
const NO_PLACE = 0xffffffff;
const PLACE_SIZE = 88;
// Each file is sorted rows of: first address, last address, then the place's row number.
const V4 = { file: 'geoip-city.dat', size: 24, last: 4, place: 8 };
const V6 = { file: 'geoip-city6.dat', size: 48, last: 16, place: 32 };

const v4Bytes = (ip: string) => Buffer.from(ip.split('.').map(Number));

/** The first 8 bytes of an IPv6 address: all the file tells apart. */
const v6Bytes = (ip: string) => {
	const [head, tail] = ip.split('%')[0].split('::');
	const words = (s?: string) => (s ? s.split(':') : []);
	const a = words(head);
	const b = words(tail);
	const all = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
	const out = Buffer.alloc(8);
	all.slice(0, 4).forEach((w, i) => out.writeUInt16BE(parseInt(w, 16) || 0, i * 2));
	return out;
};

const isPrivate = (b: Buffer) => b[0] === 10 || (b[0] === 172 && b[1] >= 16 && b[1] <= 31) || (b[0] === 192 && b[1] === 168);

export const ipPlace = async (address: any): Promise<Place | null> => {
	const ip = String(address || '').trim().replace(/^(::|0:0:0:0:0:)ffff:(?=\d+\.)/i, '');
	const kind = net.isIP(ip);
	if (!kind) return null;
	const key = kind === 4 ? v4Bytes(ip) : v6Bytes(ip);
	if (kind === 4 && isPrivate(key)) return null;
	const t = kind === 4 ? V4 : V6;
	const open: fs.promises.FileHandle[] = [];
	try {
		const dir = path.join(path.dirname(require.resolve('geoip-lite/package.json')), 'data');
		const rows = await fs.promises.open(path.join(dir, t.file), 'r');
		open.push(rows);
		const row = Buffer.alloc(t.size);
		let lo = 0;
		let hi = Math.floor((await rows.stat()).size / t.size) - 1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			await rows.read(row, 0, t.size, mid * t.size);
			if (key.compare(row, 0, key.length) < 0) hi = mid - 1;
			else if (key.compare(row, t.last, t.last + key.length) > 0) lo = mid + 1;
			else {
				const n = row.readUInt32BE(t.place);
				if (n === NO_PLACE) return { city: '', region: '', country: '' };
				const names = await fs.promises.open(path.join(dir, 'geoip-city-names.dat'), 'r');
				open.push(names);
				const place = Buffer.alloc(PLACE_SIZE);
				await names.read(place, 0, PLACE_SIZE, n * PLACE_SIZE);
				const text = (from: number, to: number) => place.toString('utf8', from, to).replace(/\0.*/s, '');
				return { country: text(0, 2), region: text(2, 5), city: text(42, PLACE_SIZE) };
			}
		}
		return null;
	} catch (e: any) {
		console.error('ip place:', e?.message);
		return null;
	} finally {
		await Promise.all(open.map(f => f.close().catch(() => undefined)));
	}
};
