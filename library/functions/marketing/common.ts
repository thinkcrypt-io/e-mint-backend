import { MarketingDay, MarketingSettings } from '../../models/tenancy/marketing.model.js';
import { grants } from '../tenantPermissions.function.js';
import { TenancyError } from '../tenancy.function.js';
import { zoneOffset } from '../commerce/zones.js';

/** What the Marketing widget's parts share (docs/marketing/EMAIL_SMS.md): who may do what, the business's clock, daily totals. */

/* --------------------------------------------------------- who (E1f) */

export type Level = 'view' | 'write' | 'send' | 'setup';

/** Managing the project includes everything; sending includes writing, writing includes seeing. */
const KEYS: Record<Level, string[]> = {
	view: ['marketing:view', 'marketing:write', 'marketing:send', 'manage-projects'],
	write: ['marketing:write', 'marketing:send', 'manage-projects'],
	send: ['marketing:send', 'manage-projects'],
	setup: ['build', 'manage-projects'],
};

export const may = (permissions: string[] = [], level: Level) => grants(permissions, KEYS[level]);

const NO: Record<Level, string> = {
	view: 'Your role doesn’t include marketing. Ask someone who manages this project.',
	write: 'Your role can see marketing but not change it. Ask someone who manages this project.',
	send: 'Your role can prepare campaigns but not send them. Ask someone who manages this project to send it.',
	setup: 'Marketing is set up by people who build or manage the project.',
};

/** Express: 403 unless their role reaches `level`. */
export const need = (level: Level) => (req: any, res: any, next: any) => (may(req.permissions, level) ? next() : res.status(403).json({ message: NO[level] }));

/* ------------------------------------------------------------ settings */

export const settingsOf = (): Promise<any> => MarketingSettings.findOne({}).lean() as any;

/** The settings of a project whose marketing is on; 409 when it isn't. */
export const settingsOn = async () => {
	const s = await settingsOf();
	if (s?.status !== 'on') throw new TenancyError(409, 'Marketing isn’t turned on for this project.', 'marketing_off');
	return s;
};

const RULES = { from: 9, to: 21, skipRecent: true, monthlyLimit: 0, stopWord: 'Stop' };
export const rulesOf = (s: any) => ({ ...RULES, ...(s?.rules || {}) });

/* ----------------------------------------------------------- the clock */

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** The business's wall clock at that instant, as a UTC date to read fields from. */
const wall = (at: number, tz: string) => new Date(at + zoneOffset(tz, at) * MIN);

/** '2026-12-30' where the business is. */
export const dayKey = (at: Date | number, tz: string) => wall(new Date(at).getTime(), tz).toISOString().slice(0, 10);

/** The instant a wall-clock hour of a day starts there. */
export const hourOn = (day: string, hour: number, tz: string) => {
	const guess = Date.parse(`${day}T00:00:00Z`) + hour * 60 * MIN;
	return new Date(guess - zoneOffset(tz, guess - zoneOffset(tz, guess) * MIN) * MIN);
};

export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

type Hours = { from: number; to: number };

export const inHours = (at: Date | number, { from, to }: Hours, tz: string) => {
	const h = wall(new Date(at).getTime(), tz).getUTCHours();
	return h >= from && h < to;
};

/** That time if messages may go out then, else the next time they may. */
export const nextOpen = (at: Date | number, hours: Hours, tz: string) => {
	if (inHours(at, hours, tz)) return new Date(at);
	const day = dayKey(at, tz);
	const today = hourOn(day, hours.from, tz);
	return today.getTime() > new Date(at).getTime() ? today : hourOn(addDays(day, 1), hours.from, tz);
};

const clock = (h: number) => `${h % 12 || 12}:00 ${h < 12 || h === 24 ? 'am' : 'pm'}`;
export const hoursText = (h: Hours) => `${clock(h.from)} to ${clock(h.to)}`;

/* -------------------------------------------------------- daily totals */

/** Adds to today's totals. In the project's scope. A total that fails to save is logged, never fails what it counts. */
export const count = async (tz: string, inc: Record<string, number>, at: Date | number = Date.now()) => {
	const some = Object.fromEntries(Object.entries(inc).filter(([, v]) => v));
	if (!Object.keys(some).length) return;
	const once = () => MarketingDay.updateOne({ day: dayKey(at, tz) }, { $inc: some }, { upsert: true });
	await once()
		// Two servers made the day at once: the second try finds it.
		.catch((e: any) => (e?.code === 11000 ? once() : Promise.reject(e)))
		.catch((e: any) => console.error('marketing day:', e?.message));
};

/** SMS sent this month, tests included (E18's monthly limit). */
export const partsThisMonth = async (tz: string) => {
	const month = dayKey(Date.now(), tz).slice(0, 7);
	const [r] = await MarketingDay.aggregate([{ $match: { day: { $gte: `${month}-01`, $lte: `${month}-31` } } }, { $group: { _id: null, n: { $sum: '$parts' } } }]);
	return r?.n || 0;
};

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export const text = (v: any, max: number) => String(v ?? '').trim().slice(0, max);

/** Test messages an hour per project: they cost the business money and reach whoever's number is typed. */
const TESTS_AN_HOUR = 20;
const recentTests = new Map<string, number[]>();
export const allowTest = (project: string) => {
	const from = Date.now() - 3600_000;
	const list = (recentTests.get(project) || []).filter(t => t > from);
	if (list.length >= TESTS_AN_HOUR) throw new TenancyError(429, `That’s ${TESTS_AN_HOUR} test messages in an hour. Wait a little, then try again.`);
	if (recentTests.size > 5000) recentTests.clear();
	recentTests.set(project, [...list, Date.now()]);
};
