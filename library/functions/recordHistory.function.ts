import History from '../models/history/model.js';
import { displayModelName } from './routeRegistry.function.js';
import { currentScope } from './tenantScope.function.js';
import { fireWebhooks } from './webhooks.function.js';
import { fireAutomations } from './automations.function.js';
import { fireCommerce } from './commerce/hooks.js';
import type { HistoryAction, HistoryChange } from '../models/history/model.js';

/**
 * Collections that never write history.
 *
 * These are append-only analytics and file bookkeeping: a page view or a click
 * is not something a person "did to a record", and at their write volume they
 * would bury the entries that matter. Add a mongoose model name here to opt a
 * collection out.
 */
const SKIP_MODELS = new Set([
	'History',
	'DeletedRecord',
	'LinkedChange',
	'ApiKey',
	'View',
	'Views',
	'ClickEvent',
	'Click',
	'File',
	'AdminFile',
	'Upload',
	'Counter',
	'Session',
	'Log',
]);

/** `businessName` -> `Business Name`, for when settings carry no title. */
const prettify = (field: string) =>
	field
		.replace(/[._]/g, ' ')
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.replace(/^./, c => c.toUpperCase())
		.trim();

/** `AdminInvoice` -> `admin invoice`, so it reads inside a sentence. */
const modelLabel = (model: string) =>
	model
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.toLowerCase()
		.trim();

/**
 * A value as it should read in a sentence.
 *
 * Everything is flattened to a string on the way in rather than resolved on the
 * way out: an ObjectId that pointed at a since-deleted document would render as
 * nothing years later, and the whole point of the log is that it still reads.
 */
const describe = (value: any): string => {
	if (value === undefined || value === null || value === '') return 'empty';
	if (Array.isArray(value)) return value.length ? value.map(describe).join(', ') : 'empty';
	if (value instanceof Date) return value.toISOString();
	if (typeof value === 'boolean') return value ? 'yes' : 'no';

	if (typeof value === 'object') {
		// A populated ref, or a raw ObjectId.
		if (value.name) return String(value.name);
		if (value.title) return String(value.title);
		if (value.code) return String(value.code);
		return String(value._id ?? value);
	}

	return String(value);
};

/** What to call the affected record in the sentence. */
const documentName = (doc: any): string =>
	doc?.name || doc?.title || doc?.subject || doc?.invoiceNumber || '';

/** The route segment the record is served under, e.g. `/admin/api/meetings`. */
const pathFromRequest = (req: any): string => {
	const base = String(req?.baseUrl || '');
	const segments = base.split('/').filter(Boolean);
	return segments[segments.length - 1] || '';
};

type DiffArgs = {
	before: Record<string, any>;
	after: Record<string, any>;
	fields: string[];
	settings?: Record<string, any>;
	/** Password fields (secretFields.function.ts): logged as changed, never with values. */
	secret?: string[];
};

/**
 * Field-level diff, limited to the fields the request actually submitted.
 *
 * Comparison is on the *rendered* strings rather than the raw values, which is
 * what stops an unchanged `ObjectId` or `Date` being reported as an edit just
 * because the two instances aren't `===`.
 */
export const diffFields = ({ before, after, fields, settings, secret = [] }: DiffArgs): HistoryChange[] => {
	const changes: HistoryChange[] = [];

	for (const field of fields) {
		// A Password field: that it changed, never what it was or is.
		if (secret.includes(field) || settings?.[field]?.secret) {
			if (after?.[field] && after[field] !== before?.[field])
				changes.push({ field, label: settings?.[field]?.title || prettify(field), from: 'hidden', to: 'a new one' });
			continue;
		}
		const from = describe(before?.[field]);
		const to = describe(after?.[field]);
		if (from === to) continue;

		changes.push({
			field,
			label: settings?.[field]?.title || prettify(field),
			from,
			to,
		});
	}

	return changes;
};

/** "post Spring menu #12" — the record as a sentence names it. */
const subjectOf = (model: string, doc: any) => {
	const name = documentName(doc);
	const code = doc?.code ? String(doc.code) : '';
	return `${modelLabel(model)}${name ? ` ${name}` : ''}${code ? ` #${code}` : ''}`;
};

type TextArgs = {
	userName: string;
	action: HistoryAction;
	model: string;
	doc: any;
	changes: HistoryChange[];
};

/**
 * The sentence stored on the entry.
 *
 * Rendered once, at write time, rather than assembled by the reader: the names
 * and codes it quotes are the ones that were true when it happened, and a
 * plain string is also what makes the log searchable.
 */
export const buildHistoryText = ({
	userName,
	action,
	model,
	doc,
	changes,
}: TextArgs): string => {
	const subject = subjectOf(model, doc);

	if (action === 'create') return `${userName} created ${subject}`;
	if (action === 'delete') return `${userName} deleted ${subject}`;

	if (changes.length === 1) {
		const { label, from, to } = changes[0];
		return `${userName} updated ${label} from ${from} to ${to} for ${subject}`;
	}

	const labels = changes.map(c => c.label).join(', ');
	return `${userName} updated ${changes.length} fields (${labels}) for ${subject}`;
};

type RecordArgs = {
	req: any;
	action: HistoryAction;
	model: string;
	doc: any;
	changes?: HistoryChange[];
	/** The route the record is served under, when it isn't the request's own (a Linked Relationship's target). */
	modelPath?: string;
	/** Added to the sentence: "(by rule Mark invoice paid from Payment PAY-0012)". */
	note?: string;
	/**
	 * Something done to the record that changes none of its fields — publishing
	 * it (docs/cms D5): the sentence with `{it}` for the record, "published {it}".
	 * Written even with no changes; no update webhooks or automations follow.
	 */
	did?: string;
};

/** Only for the chat messages model; loaded lazily — a team reply is rare and the socket module is heavy. */
const pushStaffReply = (model: string, doc: any) => {
	Promise.all([import('./dynamicModels.function.js'), import('./chatbot/socket.js')])
		.then(([dm, sock]) => {
			if (dm.routeOfModel({ modelName: model }) !== 'chat-messages') return;
			sock.pushChatMessage(doc.conversation, { role: 'staff', text: doc.text, at: doc.createdAt });
		})
		.catch((e: any) => console.error('chat push:', e?.message));
};

/**
 * Write one history entry.
 *
 * Deliberately fire-and-forget and never throws: an audit trail is not worth
 * failing a save the user already completed, so a broken write is logged and
 * swallowed. Callers do not await it.
 */
export const recordHistory = ({ req, action, model, doc, changes = [], modelPath, note, did }: RecordArgs): void => {
	try {
		if (!doc || SKIP_MODELS.has(model)) return;
		// A store keeps a product's variants in step with it (docs/ecommerce EC7) — on every save: the
		// change list below doesn't see a row list (its options) change.
		if (!did) fireCommerce({ model, event: action, doc, changes });

		// An update that changed nothing is not worth an entry — unless it did something else (published it).
		if (action === 'update' && changes.length === 0 && !did) return;

		if (!did) {
			// Inside a project, the project's webhooks hear about it too (docs/templates T-09).
			fireWebhooks({ model, event: action, doc, source: 'panel' });
			// …and its automations on that page (docs/automations).
			fireAutomations({ model, event: action, doc, changes, actor: req?.user });
			// A team reply in a website chat reaches the visitor's open chat at once (docs/chatbot CB-10).
			if (action === 'create' && doc?.role === 'staff' && doc?.conversation) pushStaffReply(model, doc);
		}

		const userName = req?.user?.name || req?.user?.username || 'Someone';
		// Inside a project the model is `T<projectId>_Client`: kept and shown as `Client` (WO-36).
		model = displayModelName(model);
		const text = did
			? `${userName} ${did.replace('{it}', subjectOf(model, doc))}${note ? ` ${note}` : ''}`
			: buildHistoryText({ userName, action, model, doc, changes }) + (note ? ` ${note}` : '');

		History.create({
			user: req?.user?._id,
			userName,
			action,
			model,
			modelPath: modelPath || pathFromRequest(req),
			document: doc?._id,
			documentName: documentName(doc),
			documentCode: doc?.code ? String(doc.code) : '',
			text,
			changes,
			shop: req?.shop,
		}).catch((e: any) => console.error('History write failed:', e?.message));
	} catch (e: any) {
		console.error('History write failed:', e?.message);
	}
};

/**
 * A project-level event for its History (WO-36): a model built or deleted,
 * the public API or the site setup changed. `text` follows the person's name
 * ("built the model Clients"). Only inside a tenant project; never throws.
 */
export const recordProjectEvent = ({
	req,
	action = 'update',
	model,
	modelPath = '',
	document,
	name = '',
	text,
	changes = [],
}: {
	req: any;
	action?: HistoryAction;
	model: string;
	modelPath?: string;
	document: any;
	name?: string;
	text: string;
	changes?: HistoryChange[];
}): void => {
	try {
		if (!currentScope()?.project || !document) return;
		const userName = req?.user?.name || 'Someone';
		History.create({ user: req?.user?._id, userName, action, model, modelPath, document, documentName: name, text: `${userName} ${text}`, changes }).catch((e: any) =>
			console.error('History write failed:', e?.message)
		);
	} catch (e: any) {
		console.error('History write failed:', e?.message);
	}
};

export default recordHistory;
