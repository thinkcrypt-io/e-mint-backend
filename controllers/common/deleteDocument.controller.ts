import { Response } from 'express';
import { GetByIdRequestType } from '../../lib/types/controller.types.js';
import mongoose from 'mongoose';
import { getErrorMessage } from '../../imports.js';
import recordHistory from '../../library/functions/recordHistory.function.js';
import { hasLinkedRules, linkedFailure, linkedFor } from '../../library/functions/linkedRelationships.function.js';
import { booksFailure, booksFor } from '../../library/functions/accounting/engine.js';
import { isAccountingProject } from '../../library/functions/accountingPanel.function.js';
import { recalculateDependents } from '../../library/functions/formulaDependents.function.js';

const deleteDocument = (model: mongoose.Model<any>) => {
	return async (req: GetByIdRequestType, res: Response): Promise<Response> => {
		try {
			const { id } = req.params;

			// Validate that the provided 'id' is a valid MongoDB ObjectId.
			if (!mongoose.Types.ObjectId.isValid(id)) {
				return res.status(400).json({ message: 'Invalid Document ID' });
			}

			// Linked Relationships: what deleting this does to the records it
			// changed or picks — taken back, left, or the delete refused.
			let plan: any = null;
			let raw: any = null;
			if (hasLinkedRules(req)) {
				const current = await model.findById(id);
				if (!current) return res.status(404).json({ message: 'Document Not Found' });
				raw = await model.collection.findOne({ _id: current._id });
				plan = await linkedFor(req, model, 'delete', current.toObject(), null);
				if (plan?.error) return res.status(400).json(plan.error);
			}

			// The books (docs/accounting AC-03): its posting is taken back; a used account / trader / product stays.
			const existing = isAccountingProject((req as any).project) ? await model.findById(id) : null;
			const books = existing ? await booksFor(req as any, model, 'delete', existing.toObject(), null) : null;
			if (books?.error) return res.status(400).json(books.error);
			// A used account isn't deleted but marked inactive (HK parity C16): its history stays.
			if (books?.deactivate) {
				await model.updateOne({ _id: existing._id }, { $set: { isActive: false } });
				recordHistory({ req, action: 'update', model: model.modelName, doc: { ...existing.toObject(), isActive: false }, changes: [{ field: 'isActive', label: 'Active', from: existing.isActive !== false, to: false }] } as any);
				return res.status(200).json({ message: books.deactivate, id, deactivated: true });
			}
			if (books && !raw) raw = await model.collection.findOne({ _id: existing._id });

			// Attempt to delete the document with the given ID.
			const data = await model.findByIdAndDelete(id);

			// If no document was deleted, throw a 404 error.
			if (!data) {
				return res.status(404).json({ message: 'Document Not Found' });
			}

			let also: any[] = [];
			if (plan)
				try {
					also = await plan.apply(data);
				} catch (e) {
					if (raw) await model.collection.insertOne(raw);
					return linkedFailure(res, e);
				}

			if (books?.apply)
				try {
					await books.apply(data);
				} catch (e) {
					if (raw) await model.collection.insertOne(raw);
					return booksFailure(res, e);
				}

			// Records whose formulas read this one through a link: it reads as 0 now.
			await recalculateDependents(req.app, model, [data._id]);

			// `findByIdAndDelete` hands back the document as it was, which is the
			// only chance to record what was removed — after this it is gone.
			recordHistory({ req, action: 'delete', model: model.modelName, doc: data });

			// Respond with a success message if deletion was successful.
			return res.status(200).json({ message: `Document Deleted Successfully`, id: id, ...(also.length > 0 && { linked: also }) });
		} catch (error: any) {
			// In case of any errors,
			// extract the error message and return a 500 Internal Server Error response.
			const message = getErrorMessage(error);
			return res.status(500).json({ message });
		}
	};
};

export default deleteDocument;
