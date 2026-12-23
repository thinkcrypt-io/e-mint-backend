import mongoose, { Schema } from 'mongoose';

/**
 * What the person ticked on one page of a website that was read, and what of it is in the knowledge base
 * (docs/web-extraction WX-06, WX-10). Kept apart from `web-pages`, which are replaced each time the site is read.
 * The knowledge base is what's ticked: `hash` is the ticked text now, `built` the text its entries were written from.
 */
const schema = new Schema<any>(
	{
		run: { type: Schema.Types.ObjectId, required: true },
		/** The page's name on the site, as in `web-pages`. */
		key: { type: String, required: true },
		kind: { type: String, enum: ['page', 'file', 'shared'], default: 'page' },
		url: { type: String, default: '' },
		title: { type: String, default: '' },
		order: { type: Number, default: 0 },
		/** False only while entries written from it are still in the knowledge base. */
		ticked: { type: Boolean, default: true },
		/** The whole page, whatever it holds; otherwise only these sections (sections.ts). */
		all: { type: Boolean, default: true },
		sections: { type: [String], default: [] },
		words: { type: Number, default: 0 },
		hash: { type: String, default: '' },
		built: { type: String, default: '' },
		/** At the last reading: there; not on the website any more; or not read that time, so nothing is known. */
		state: { type: String, enum: ['ok', 'gone', 'unread'], default: 'ok' },
		/** The build it's part of, and what was ticked when that began: ticking during a build is for the next one. */
		job: Schema.Types.ObjectId,
		jobAll: Boolean,
		jobSections: { type: [String], default: undefined },
		jobHash: String,
		jobRemove: Schema.Types.ObjectId,
	},
	{ timestamps: true }
);
schema.index({ run: 1, key: 1 }, { unique: true });

export default mongoose.model<any>('WebPick', schema, 'web-picks');
