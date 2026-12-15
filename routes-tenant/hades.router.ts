import express from 'express';
import { tenantProtectAccount } from '../middleware/tenant/protect.tenant.middleware.js';
import { handle, publicUser } from '../library/functions/tenancy.function.js';
import { hadesProjects } from '../library/functions/hades.function.js';

/**
 * /tenant/api/hades — Hades, the AI employee (docs/hades-panel). Account routes: any signed-in tenant user.
 *
 *   GET /me   { user, projects: [{ _id, name, publicSlug, organization, live, createdAt }] } — the Hades projects
 *             (edition 'hades') the account can open, in every organization it belongs to
 */
const router = express.Router();
router.use(tenantProtectAccount);

router.get(
	'/me',
	handle(async (req: any) => ({ user: publicUser(req.user), projects: await hadesProjects(req.user) }))
);

export default router;
