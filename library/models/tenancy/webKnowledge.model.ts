import mongoose, { Schema } from 'mongoose';

/**
 * One piece of knowledge AI wrote from a page of a website (docs/web-extraction WX-10): the same as `doc-knowledge`,
 * with its page. `live` entries are the knowledge base; the rest belong to a build that hasn't finished.
 */
const schema = new Schema<any>(
	{
		run: { type: Schema.Types.ObjectId, required: true },
		build: { type: Schema.Types.ObjectId, required: true },
		live: { type: Boolean, default: false },
		/** The page's name on the site, its address and title, and where it comes among the pages. */
		page: { type: String, required: true },
		url: { type: String, default: '' },
		pageTitle: { type: String, default: '' },
		pageOrder: { type: Number, default: 0 },
		part: { type: Number, default: 0 },
		order: { type: Number, default: 0 },
		kind: { type: String, enum: ['article', 'qa', 'fact'], required: true },
		title: { type: String, required: true, trim: true, maxlength: 500 },
		content: { type: String, required: true, trim: true, maxlength: 20000 },
		sources: { type: [Schema.Types.Mixed], default: [] },
		/** Numbers, emails and links the AI wrote that aren't in the page's text. */
		check: { type: [String], default: [] },
	},
	{ timestamps: true }
);
schema.index({ run: 1, live: 1, pageOrder: 1, page: 1, part: 1, order: 1 });
schema.index({ run: 1, build: 1, part: 1 });

export default mongoose.model<any>('WebKnowledge', schema, 'web-knowledge');
