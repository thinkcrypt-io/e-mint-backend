import type { Paid, pricesFor } from './knowledge.js';

/**
 * Whose files and websites a request is about. The same routes serve the super admin (/admin/api/doc-extraction,
 * /web-extraction) and a project's Hades (/tenant/api/p/:projectId/hades/knowledge, docs/hades-panel HD-35); what
 * differs is here. The mount puts it on `req.owner`, and without one every route refuses.
 */
export type What = 'view' | 'create' | 'edit' | 'delete';
type Models = ReturnType<typeof pricesFor>;

export type Owner = {
	/** Every query for a run carries this: nobody reaches another owner's. */
	find: { scope: 'admin' } | { scope: 'project'; project: any };
	/** Express middleware that lets the request on, or answers it. */
	allow: (what: What) => any[];
	/** Set for a project: it pays in credits, sees no dollars or model names, and has limits. */
	project?: {
		files: number;
		websites: number;
		pages: number;
		/** The writers it can pick, with credits instead of dollars. */
		offer: (models: Models) => Promise<any>;
		pay: (model: string, models: Models) => Promise<Paid>;
		writer: (model: string) => string;
		/** An error in words a customer can use. */
		say: (message: string) => string;
		/** What Hades knows changed. */
		changed: () => void;
		log: (text: string) => void;
	};
};

export const can = (what: What) => (req: any, res: any, next: any) => {
	const steps = req.owner?.allow?.(what);
	if (!Array.isArray(steps) || !steps.length) return res.status(403).json({ message: 'You can’t open this.' });
	const step = (i: number) => (e?: any) => (e ? next(e) : i < steps.length ? steps[i](req, res, step(i + 1)) : next());
	step(0)();
};

export const creator = (req: any) => ({ user: req.user?._id, ...req.owner.find });
