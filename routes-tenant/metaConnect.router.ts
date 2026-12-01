import express from 'express';
import mongoose from 'mongoose';
import TenantProject from '../library/models/tenancy/tenantProject.model.js';
import { runUnscoped } from '../library/functions/tenantScope.function.js';
import { ConnectError, finishLogin, mintMetaReady, readState, tenantUrl } from '../library/functions/chatbot/socialConnect.js';

/**
 * /tenant/api/meta — where Facebook Login for Business sends the person back (docs/social-connect MB-02).
 *
 *   GET /callback?code=…&state=…   no Mint login here (it's a browser redirect from facebook.com): the signed state
 *                                  says which project and person started it, for 15 minutes. The Pages are kept for
 *                                  the person to pick, then the browser goes back to the project's Social bot page
 *                                  with ?meta=<pending id>, or ?meta_error=<why>.
 */
const router = express.Router();

const back = (slug: string, q: Record<string, string>) => `${tenantUrl()}/${slug ? `${encodeURIComponent(slug)}/` : ''}social-bot?${new URLSearchParams(q).toString()}`;

router.get('/callback', async (req: any, res) => {
	const s = readState(String(req.query.state || ''));
	let slug = '';
	try {
		if (s && mongoose.isValidObjectId(s.project)) {
			const p: any = await runUnscoped(() => TenantProject.findById(s.project, { publicSlug: 1, isActive: 1 }).lean());
			slug = p && p.isActive !== false ? String(p.publicSlug || p._id) : '';
		}
		if (!s || !slug) return res.redirect(302, `${tenantUrl()}/?meta_error=${encodeURIComponent('That Facebook sign-in link has expired. Open the Social bot page and press Connect Facebook again.')}`);
		if (!mintMetaReady()) return res.redirect(302, back(slug, { meta_error: 'Connect Facebook isn’t set up on this server yet.' }));
		if (req.query.error) {
			const why = String(req.query.error_reason || req.query.error || '') === 'user_denied' ? 'You cancelled the Facebook sign-in.' : String(req.query.error_description || 'Facebook didn’t finish the sign-in.');
			return res.redirect(302, back(slug, { meta_error: why.slice(0, 300) }));
		}
		const code = String(req.query.code || '');
		if (!code) return res.redirect(302, back(slug, { meta_error: 'Facebook didn’t send a sign-in code.' }));
		const pending = await finishLogin(code, s);
		res.redirect(302, back(slug, { meta: pending }));
	} catch (e: any) {
		console.error('meta callback:', e?.message);
		const why = e instanceof ConnectError ? e.message : 'Something went wrong finishing the Facebook sign-in.';
		res.redirect(302, slug ? back(slug, { meta_error: why.slice(0, 300) }) : `${tenantUrl()}/?meta_error=${encodeURIComponent(why.slice(0, 300))}`);
	}
});

export default router;
