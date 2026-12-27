import mongoose, { Schema } from 'mongoose';

/**
 * One document extraction run (docs/doc-extraction D6, DX-01c): the uploaded file and its `Extraction` (both in
 * GridFS, bucket `doc-extraction`, so neither meets Mongo's 16 MB document limit), and the job state the worker
 * dyno moves along. Platform data: the super admin's runs now; tenants' runs later carry `project`.
 */
const schema = new Schema<any>(
	{
		name: { type: String, required: true, trim: true, maxlength: 300 },
		type: { type: String, default: '' },
		bytes: { type: Number, default: 0 },
		sha256: { type: String, default: '' },
		fileId: { type: Schema.Types.ObjectId, required: true },
		resultId: { type: Schema.Types.ObjectId },
		options: {
			ocr: { type: String, enum: ['auto', 'always', 'off'], default: 'auto' },
			langs: { type: String, default: 'eng+ben' },
		},
		status: { type: String, enum: ['queued', 'running', 'done', 'failed'], default: 'queued', index: true },
		progress: { done: { type: Number, default: 0 }, of: { type: Number, default: 0 }, stage: { type: String, default: '' } },
		/** The result's headline numbers, so lists need no GridFS read. */
		stats: { type: Schema.Types.Mixed },
		warnings: { type: [Schema.Types.Mixed], default: [] },
		engine: { type: String, default: '' },
		/** The last finished result's numbers when it was re-run (DX-08), so the page can show what changed. */
		previous: { engine: String, type: String, stats: Schema.Types.Mixed, warnings: [Schema.Types.Mixed], finishedAt: Date },
		/** The knowledge AI wrote from the result (DX-21…24), its entries in `doc-knowledge`. A second job on the run. */
		knowledge: {
			status: { type: String, enum: ['queued', 'running', 'done', 'failed'] },
			model: String,
			/** The build being written, and the finished one the page shows. */
			build: Schema.Types.ObjectId,
			shown: Schema.Types.ObjectId,
			/** `finishedAt` of the result it was written from: differs after a re-run. */
			source: Date,
			parts: Number,
			doneParts: { type: [Number], default: undefined },
			counts: Schema.Types.Mixed,
			usage: Schema.Types.Mixed,
			notes: { type: [String], default: undefined },
			error: String,
			attempts: Number,
			lockedBy: String,
			lockedAt: Date,
			queuedAt: Date,
			finishedAt: Date,
			/** A project's build is paid in credits: whose, the least it needs (milli-credits, held while it runs), and what it took. */
			organization: Schema.Types.ObjectId,
			hold: Number,
			credits: Number,
			/** When what Hades knows from it last changed, and whether its owner has told him not to use it. */
			changedAt: Date,
			off: Boolean,
		},
		error: { type: String, default: '' },
		attempts: { type: Number, default: 0 },
		lockedBy: { type: String, default: '' },
		lockedAt: { type: Date },
		startedAt: { type: Date },
		finishedAt: { type: Date },
		/** Where it was started: the super admin's /doc-extraction, or a project's Hades (docs/hades-panel HD-35). */
		scope: { type: String, enum: ['admin', 'project'], default: 'admin' },
		project: { type: Schema.Types.ObjectId },
		createdBy: { type: Schema.Types.ObjectId },
	},
	{ timestamps: true }
);
schema.index({ status: 1, createdAt: 1 });
schema.index({ scope: 1, createdAt: -1 });
/** A project's own runs; `sparse` can't leave the super admin's out of a compound index, a filter can. */
schema.index({ project: 1, createdAt: -1 }, { partialFilterExpression: { scope: 'project' } });
schema.index({ 'knowledge.status': 1, 'knowledge.queuedAt': 1 }, { sparse: true });

export default mongoose.model<any>('DocExtraction', schema, 'doc-extractions');
