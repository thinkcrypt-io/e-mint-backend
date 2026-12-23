import mongoose, { Schema } from 'mongoose';

/**
 * One address of a website that was read (docs/web-extraction): a page, a linked file, or the text the site's pages
 * share. `queued` ones are the crawl's to-do list, so a restarted worker carries on from it.
 */
const schema = new Schema<any>(
	{
		run: { type: Schema.Types.ObjectId, required: true },
		kind: { type: String, enum: ['page', 'file', 'shared'], default: 'page' },
		/** The page's one name on the site: path and sorted parameters (webExtract/urls.ts). */
		key: { type: String, required: true },
		url: { type: String, required: true },
		state: { type: String, enum: ['queued', 'done'], default: 'queued' },
		/** ok, redirect, broken, refused, unreachable, blocked (robots.txt), skipped (over a limit), other (not a page), unreadable (a file). */
		outcome: { type: String, default: '' },
		reason: { type: String, default: '' },
		/** Clicks from the home page, and the order pages are read in. */
		depth: { type: Number, default: 0 },
		order: { type: Number, default: 0 },
		/** The page it was first found on. */
		from: { type: String, default: '' },
		inSitemap: { type: Boolean, default: false },
		attempts: { type: Number, default: 0 },
		status: Number,
		to: String,
		ms: Number,
		bytes: Number,
		type: String,
		title: String,
		description: String,
		h1: { type: [String], default: undefined },
		lang: String,
		canonical: String,
		noindex: Boolean,
		siteName: String,
		image: String,
		words: Number,
		/** Words that aren't in the shared text. */
		ownWords: Number,
		needsJs: Boolean,
		/** Drawn by an app framework; it said something was loading; so some of its text is probably missing. */
		app: Boolean,
		loading: Boolean,
		partial: Boolean,
		linkedFrom: Number,
		brokenLinks: { type: [Schema.Types.Mixed], default: undefined },
		issues: { type: [String], default: undefined },
		duplicateOf: String,
		/** The text in reading order, the indexes in it that are shared text, and the chunks of the rest. */
		blocks: { type: [Schema.Types.Mixed], default: undefined },
		shared: { type: [Number], default: undefined },
		chunks: { type: [Schema.Types.Mixed], default: undefined },
		cut: Boolean,
		/** Of all its text (same page twice), and of its own text (did it change since last time). */
		textHash: String,
		hash: String,
		links: { type: [Schema.Types.Mixed], default: undefined },
		external: { type: [Schema.Types.Mixed], default: undefined },
		images: { type: [Schema.Types.Mixed], default: undefined },
		noAlt: Number,
		embeds: { type: [String], default: undefined },
		emails: { type: [String], default: undefined },
		phones: { type: [String], default: undefined },
		social: { type: [String], default: undefined },
		addresses: { type: [String], default: undefined },
		hours: { type: [String], default: undefined },
		languages: { type: [String], default: undefined },
		data: { type: [Schema.Types.Mixed], default: undefined },
		warnings: { type: [Schema.Types.Mixed], default: undefined },
	},
	{ timestamps: true }
);
schema.index({ run: 1, key: 1 }, { unique: true });
schema.index({ run: 1, state: 1, kind: 1, order: 1 });

export default mongoose.model<any>('WebPage', schema, 'web-pages');
