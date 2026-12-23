import mongoose, { Schema } from 'mongoose';

/**
 * One reading of a website (docs/web-extraction): what was asked, how the crawl is going, and once it's done the
 * audit and the facts found about the site. Its pages are in `web-pages`. The extraction worker takes it in slices
 * (`lockedBy` is set only during one), so `running` with no lock means "waiting for its next turn".
 */
const schema = new Schema<any>(
	{
		/** The address as it was given, and the site's real one after redirects. */
		url: { type: String, required: true, maxlength: 800 },
		origin: { type: String, default: '' },
		hosts: { type: [String], default: [] },
		name: { type: String, default: '', maxlength: 300 },
		options: {
			maxPages: { type: Number, default: 1000 },
			files: { type: Boolean, default: true },
			robots: { type: Boolean, default: true },
		},
		status: { type: String, enum: ['queued', 'running', 'done', 'failed'], default: 'queued' },
		stage: { type: String, enum: ['start', 'pages', 'files', 'finish', 'done'], default: 'start' },
		progress: { read: { type: Number, default: 0 }, found: { type: Number, default: 0 }, files: { type: Number, default: 0 }, filesFound: { type: Number, default: 0 }, current: { type: String, default: '' } },
		/** Asked to stop: keep what was read. */
		stop: { type: Boolean, default: false },
		/** robots.txt and sitemap findings, and the rules the crawl follows. */
		site: { type: Schema.Types.Mixed },
		robotsTxt: { type: String, default: '' },
		/** The site asked us to slow down (429 / 503): one page at a time from then on. */
		slow: { type: Boolean, default: false },
		/** Paths with more `?…` addresses than are read. */
		variantPaths: { type: [String], default: [] },
		stats: { type: Schema.Types.Mixed },
		/** Pages with each problem: { missing_title: 3, … }. */
		issues: { type: Schema.Types.Mixed },
		facts: { type: Schema.Types.Mixed },
		notes: { type: [String], default: [] },
		error: { type: String, default: '' },
		engine: { type: String, default: '' },
		attempts: { type: Number, default: 0 },
		lockedBy: { type: String, default: '' },
		lockedAt: { type: Date },
		waitUntil: { type: Date },
		/** When it last had a turn: the one that waited longest goes next. */
		turnAt: { type: Date, default: () => new Date() },
		startedAt: { type: Date },
		finishedAt: { type: Date },
		/** How long the reading that is shown took, in ms: a reading again that fails doesn't change it. */
		took: Number,
		scope: { type: String, enum: ['admin', 'project'], default: 'admin' },
		project: { type: Schema.Types.ObjectId },
		createdBy: { type: Schema.Types.ObjectId },
	},
	{ timestamps: true, minimize: false }
);
schema.index({ status: 1, turnAt: 1 });
schema.index({ scope: 1, createdAt: -1 });

export default mongoose.model<any>('WebExtraction', schema, 'web-extractions');
