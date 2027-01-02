import express from 'express';
import { LOOKS, iconPng, isIcon, leftPng, type IconLook } from '../library/functions/marketing/email/art.js';

/**
 * Pictures in marketing emails that Mint draws (docs/marketing/EMAIL_SMS.md §23): /public/email/…
 *   icon/<page>-<color|dark|light>.png        a social page's icon
 *   left/<unix time>-<back>-<words>-<en|bn>.png   the time left until then, as it is now
 * The address says everything, so there's nothing to look up and nothing about who opened it.
 */
const router = express.Router();

const send = async (res: any, make: () => Promise<Buffer>, keep: string) => {
	try {
		const png = await make();
		res.setHeader('Cache-Control', keep);
		return res.type('png').send(png);
	} catch (e: any) {
		console.error('email picture:', e?.message);
		return res.status(500).end();
	}
};

router.get('/icon/:file', (req, res) => {
	const m = req.params.file.match(/^([a-z]{1,20})-([a-z]{1,10})\.png$/);
	if (!m || !isIcon(m[1]) || !(LOOKS as readonly string[]).includes(m[2])) return res.status(404).end();
	return send(res, () => iconPng(m[1], m[2] as IconLook), 'public, max-age=31536000, immutable');
});

router.get('/left/:file', (req, res) => {
	const m = req.params.file.match(/^(\d{1,11})-([0-9a-f]{6})-([0-9a-f]{6})-(en|bn)\.png$/);
	if (!m) return res.status(404).end();
	return send(res, () => leftPng(Number(m[1]), m[2], m[3], m[4] as 'en' | 'bn'), 'no-cache, no-store, must-revalidate, max-age=0');
});

export default router;
