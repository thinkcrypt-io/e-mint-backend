import { Response } from 'express';
import mongoose from 'mongoose';
import { stackSort } from '../../functions/listOrder.function.js';

/**
 * GET /<route>/get/stack/:id — the records before and after this one in the
 * table it was opened from: `{ prev, next }`, each an id or null at the ends.
 *
 * It takes the list's own parameters (`?sort=…&search=…&status=open`; none is
 * every record, newest first) and runs after the list's own middlewares, so
 * `req.queryHelper` is what the list would return — permission and per-record
 * access included. `req.recordQuery` is what the person may open one by one.
 *
 * The record itself needn't match the filters any more: closing a ticket in a
 * list of open ones still leaves Next going on from where it stood.
 */
const getStack = (Model: mongoose.Model<any>) => {
	return async (req: any, res: Response): Promise<Response> => {
		try {
			const { id } = req.params;
			if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ message: 'Invalid document ID format.' });
			const _id = new mongoose.Types.ObjectId(id);

			if (!(await Model.exists({ $and: [req.recordQuery || {}, { _id }] }))) return res.status(404).json({ message: 'Document Not Found' });

			// Cast the way find() would: an aggregate takes values as they come.
			let listed: any;
			try {
				listed = Model.find(req.queryHelper || {}).cast(Model);
			} catch (e: any) {
				return res.status(400).json({ message: `A filter doesn’t fit its field: ${e.message}` });
			}

			const sortBy = stackSort(req.meta?.sort);
			const [row] = await (Model as any).aggregate([
				{ $match: { $or: [listed, { _id }] } },
				// Only what the order needs is carried through the sort.
				{ $project: Object.fromEntries(Object.keys(sortBy).map(k => [k, 1])) },
				{
					$setWindowFields: {
						sortBy,
						output: {
							__prev: { $shift: { output: '$_id', by: -1 } },
							__next: { $shift: { output: '$_id', by: 1 } },
						},
					},
				},
				{ $match: { _id } },
			]);
			return res.status(200).json({ prev: row?.__prev || null, next: row?.__next || null });
		} catch (e: any) {
			console.error('getStack:', e.message);
			return res.status(500).json({ message: e.message });
		}
	};
};

export default getStack;
