import { Response } from 'express';
import mongoose from 'mongoose';
import recordHistory, { diffFields } from '../../library/functions/recordHistory.function.js';
import { applyFormulasLinked } from '../../library/functions/formula.function.js';
import { recalculateDependents } from '../../library/functions/formulaDependents.function.js';
import { secretPaths } from '../../library/functions/secretFields.function.js';
import { lockedChanges, lockedMessage } from '../../library/functions/fieldLocks.function.js';
import { hasLinkedRules, linkedFailure, linkedFor } from '../../library/functions/linkedRelationships.function.js';
import { booksFailure, booksFor } from '../../library/functions/accounting/engine.js';
import { duplicateMessage } from '../../lib/functions/getErrorMessage.js';

type EndwareType = {
	model: mongoose.Model<any>;
	select?: string;
	allowEdits: string[];
	/** The model's settings, used only to title the changed fields in the
	 *  history entry (`category` -> `Category`). Optional: callers that predate
	 *  the history log still work, the field name is just prettified instead. */
	settings?: Record<string, any>;
};

const updateDocument = ({ model, allowEdits, settings }: EndwareType) => {
	return async (req: any, res: Response): Promise<Response> => {
		try {
			const { id } = req.params;

			let data: any = await model.findOne({ _id: id, shop: req.shop });

			if (!data) {
				return res.status(404).json({ message: 'Document Not Found' });
			}

			const updates = Object.keys(req.body);
			const isValidOperation = updates.every(update => allowEdits.includes(update));

			if (!isValidOperation) {
				const invalidUpdates = updates.filter(update => !allowEdits.includes(update));
				return res.status(400).json({
					message: `Invalid fields: '${invalidUpdates.join(', ')}' not allowed`,
				});
			}

			// Snapshot before the assignments below mutate `data` in place —
			// after them there is nothing left to compare the new values against.
			const before = data.toObject();
			// As stored, to put back exactly if a linked record can't be updated.
			const beforeRaw = await model.collection.findOne({ _id: data._id });

			// Conditional read-only (settings `lockWhen`): a field the record's
			// current state has locked — a paid bill's status — keeps its value.
			const locked = lockedChanges(settings, before, req.body);
			if (locked.length) return res.status(400).json({ message: lockedMessage(locked), locked });

			updates.forEach((update: any) => (data[update] = req.body[update]));
			// Read-only autofill fields, set from the records picked (docs/autofill).
			const autofilled = Object.keys(req.autofilled || {});
			autofilled.forEach(key => (data[key] = req.autofilled[key]));
			// Formula fields, from the record as it now stands.
			await applyFormulasLinked(data, req.formulas, model);
			// Fields hidden by the form's conditions aren't required (formRules.function.ts).
			const hidden: string[] = req.formHidden || [];
			// Linked Relationships: what this change does to the records it picks,
			// worked out from the checked record before anything is written.
			const rules = hasLinkedRules(req);
			if (hidden.length || rules) await data.validate(hidden.length ? { pathsToSkip: hidden } : undefined);
			const plan = rules ? await linkedFor(req, model, 'update', before, data.toObject()) : null;
			if (plan?.error) return res.status(400).json(plan.error);
			// The books (docs/accounting AC-03): a posting document is checked before it is saved.
			const books = await booksFor(req, model, 'update', before, data.toObject());
			if (books?.error) return res.status(400).json(books.error);
			if (books?.set) data.set(books.set);

			const saved = await data.save(hidden.length || rules ? { validateBeforeSave: false } : undefined);

			let also: any[] = [];
			if (plan)
				try {
					also = await plan.apply(saved);
				} catch (e) {
					// The record goes back to how it was, with the rest.
					if (beforeRaw) await model.collection.replaceOne({ _id: saved._id }, beforeRaw);
					return linkedFailure(res, e);
				}

			if (books?.apply)
				try {
					const posted = await books.apply(saved);
					// What the books set on it (status, cost of goods), in the answer too.
					if (posted?.patch) saved.set(posted.patch);
				} catch (e) {
					if (beforeRaw) await model.collection.replaceOne({ _id: saved._id }, beforeRaw);
					return booksFailure(res, e);
				}

			// Records whose formulas read this one through a link (`tax.amount`).
			await recalculateDependents(req.app, model, [saved._id], [...updates, ...autofilled, ...(req.formulas || []).map((f: any) => f.key)]);

			recordHistory({
				req,
				action: 'update',
				model: model.modelName,
				doc: saved,
				changes: diffFields({
					before,
					after: saved.toObject(),
					// Only what this request actually submitted: comparing every path
					// would report timestamps and defaults as user edits.
					fields: [...updates, ...autofilled, ...(req.formulas || []).map((f: any) => f.key)],
					settings,
					secret: secretPaths(model.schema),
				}),
			});

			return res.status(200).json({ message: 'Information Updated Successfylly', doc: saved, ...(also.length > 0 && { linked: also }) });
		} catch (e: any) {
			console.error(e.message);
			// A value the model refuses (outside its allowed values, the wrong type) is the request's fault.
			const invalid = e instanceof mongoose.Error.ValidationError || e instanceof mongoose.Error.CastError;
			// A value another record already has under a unique field (a product's barcode): 409 in words.
			const dup = duplicateMessage(e);
			if (dup) return res.status(409).json({ message: dup });
			return res.status(invalid ? 400 : 500).json({ message: e.message });
		}
	};
};

export default updateDocument;
