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
		/** The text many pages shared at the last reading, by hash, so the next one treats it the same. */
		sharedKeys: { type: [String], default: undefined, select: false },
		/** Writing the knowledge base from what's ticked (WX-10): the last build, its entries in `web-knowledge`. */
		knowledge: {
			status: { type: String, enum: ['queued', 'running', 'done', 'failed'] },
			model: String,
			build: Schema.Types.ObjectId,
			/** Pages this build writes, and pages whose entries it takes out. */
			writing: Number,
			removing: Number,
			parts: Number,
			doneParts: { type: [Number], default: undefined },
			/** Pages with text that couldn't be turned into knowledge: they stay on the list of what to write. */
			lost: { type: [String], default: undefined },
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
		scope: { type: String, enum: ['admin', 'project'], default: 'admin' },
		project: { type: Schema.Types.ObjectId },
		createdBy: { type: Schema.Types.ObjectId },
	},
	{ timestamps: true, minimize: false }
);
schema.index({ status: 1, turnAt: 1 });
schema.index({ scope: 1, createdAt: -1 });
/** A project's own runs; `sparse` can't leave the super admin's out of a compound index, a filter can. */
schema.index({ project: 1, createdAt: -1 }, { partialFilterExpression: { scope: 'project' } });
schema.index({ 'knowledge.status': 1, 'knowledge.queuedAt': 1 }, { sparse: true });

export default mongoose.model<any>('WebExtraction', schema, 'web-extractions');
