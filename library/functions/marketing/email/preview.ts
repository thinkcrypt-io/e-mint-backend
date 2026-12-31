import { MarketingContact } from '../../../models/tenancy/marketing.model.js';
import { TenancyError, isId } from '../../tenancy.function.js';
import { LIVE } from '../contacts.js';
import { personOf } from '../campaigns.js';
import { settingsOn, text } from '../common.js';
import { emailReady } from '../mail.js';
import { SAMPLE_CODE, linkBase, type Person } from '../sms.js';
import { brandOf } from './brand.js';
import { checkEmail } from './checks.js';
import { fill } from './tags.js';
import { personalize, renderEmail } from './render.js';
import { checkDoc } from './validate.js';

/**
 * POST /email/preview — { doc, subject, preview, contact? }: the email exactly as it will be sent, for one of the contacts
 * (the newest with an email address, unless one is named), its plain text, and what's in the way (docs/marketing ES-11).
 */
export const previewEmail = async (req: any) => {
	if (!emailReady()) throw new TenancyError(400, 'Email is coming. You can send SMS now.', 'email_coming');
	const settings = await settingsOn();
	const body = req.body || {};
	const doc = checkDoc(body.doc);
	const subject = text(body.subject, 200);
	const preview = text(body.preview, 200);
	const [brand, contact] = await Promise.all([
		brandOf(req.project),
		isId(body.contact) ? MarketingContact.findOne({ _id: body.contact, ...LIVE }).lean() : MarketingContact.findOne({ email: { $type: 'string' }, ...LIVE }).sort({ createdAt: -1 }).lean(),
	]);
	const person: Person = contact ? personOf(contact) : {};
	const drawn = renderEmail(doc, brand, { subject, preview });
	const mine = personalize(drawn, { person, unsubscribe: `https://${linkBase()}/${SAMPLE_CODE}` });
	return {
		...mine,
		subject: fill(subject, person, false),
		preview: fill(preview, person, false),
		for: contact ? { _id: String((contact as any)._id), name: person.name || '', email: person.email || '' } : null,
		bytes: Buffer.byteLength(mine.html),
		checks: checkEmail(doc, { brand, subject, preview, details: settings.details, html: mine.html }),
	};
};
