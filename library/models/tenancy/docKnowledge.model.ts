import mongoose, { Schema } from 'mongoose';

/**
 * One piece of knowledge written by AI from an extraction run (docs/doc-extraction DX-21…24): an article, a question
 * with its answer, or a fact. `build` is the run of the builder that wrote it, so a new build can replace the old one
 * only once it has finished. `title` and `content` match `chatbot-knowledge`, where an entry can go later.
 */
const schema = new Schema<any>(
	{
		run: { type: Schema.Types.ObjectId, required: true },
		build: { type: Schema.Types.ObjectId, required: true },
		/** The batch it came from and its place there: the document's order. */
		part: { type: Number, default: 0 },
		order: { type: Number, default: 0 },
		kind: { type: String, enum: ['article', 'qa', 'fact'], required: true },
		title: { type: String, required: true, trim: true, maxlength: 500 },
		content: { type: String, required: true, trim: true, maxlength: 20000 },
		/** Where in the file: the chunks it was written from. */
		sources: { type: [Schema.Types.Mixed], default: [] },
		/** Numbers, emails and links the AI wrote that aren't in the source text. Empty = nothing to check. */
		check: { type: [String], default: [] },
	},
	{ timestamps: true }
);
schema.index({ run: 1, build: 1, part: 1, order: 1 });

export default mongoose.model<any>('DocKnowledge', schema, 'doc-knowledge');
