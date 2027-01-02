import express from 'express';
import multer from 'multer';
import { handle } from '../library/functions/tenancy.function.js';
import { recordProjectEvent } from '../library/functions/recordHistory.function.js';
import { need } from '../library/functions/marketing/common.js';
import { mailDomain } from '../library/functions/marketing/mail.js';
import { balancesNow, countryRules } from '../library/functions/marketing/accounts.js';
import { deleteData, marketingView, openCampaigns, remove, removeSmsAccount, saveMailAccount, saveMarketing, confirmSmsAccount, saveSmsAccount, testMailAccount, testSmsAccount, turnOff, turnOn } from '../library/functions/marketing/setup.js';
import { addDetails, deleteContacts, deleteGroup, exportContacts, getContact, importRows, listContacts, listGroups, lookGroup, moveContacts, saveContact, saveGroup } from '../library/functions/marketing/contacts.js';
import {
	askToSend,
	calendar,
	campaignOf,
	campaignPeople,
	campaignReport,
	cancelCampaign,
	checkCampaign,
	createCampaign,
	deleteCampaign,
	deleteTemplate,
	listCampaigns,
	listTemplates,
	moveCampaign,
	oneCampaign,
	pauseCampaign,
	resumeCampaign,
	saveCampaign,
	saveTemplate,
	sendCampaign,
	showEmail,
	testCampaign,
} from '../library/functions/marketing/campaigns.js';
import { isMail, whoOf } from '../library/functions/marketing/who.js';
import { brandView, saveBrand } from '../library/functions/marketing/email/brand.js';
import { createDesign, deleteDesign, deleteSection, emailProducts, getDesign, keepSection, listDesigns, listSections, listStarters, nameSection, previewEmail, readDesign, saveDesign, testEmail } from '../library/functions/marketing/email/designs.js';
import { MAX_BYTES, emailPicture } from '../library/functions/marketing/email/pictures.js';
import { getVersion, listVersions } from '../library/functions/marketing/email/versions.js';
import { dashboard } from '../library/functions/marketing/dashboard.js';
import { listSources, removeSource, saveSource, syncNow } from '../library/functions/marketing/sources.js';

/**
 * /tenant/api/p/:projectId/marketing — the Marketing widget (docs/marketing/EMAIL_SMS.md). Who may do what is
 * marketing/common.ts `need`: view, write, send, setup (E1f).
 *
 *   GET /                      status, what this person can do, channels, business, rules, the gateways for the country, problems
 *   PUT /                      { channels?, business?, rules? }                                              setup
 *   PUT /sms, POST /sms/test, GET /sms/balance       the SMS account; the key is never sent back              setup
 *   POST /sms/confirm                                whether an own gateway's test arrived, and its yes       setup
 *   PUT /mail, POST /mail/test, GET /mail/domain     which email account, its limits and test, its domain's records  setup
 *   GET /open, POST /on, /off, /remove, DELETE /data   on, off, removed; what that would stop                 setup
 *   GET /dashboard?days, GET /calendar?from&to
 *   /contacts, /contacts/import, /contacts/groups, /contacts/delete, /contacts/export.csv, /details
 *   /sources (POST, DELETE /:id, POST /:id/sync)     pages whose records are kept as contacts
 *   /groups, POST /groups/look
 *   /campaigns, /campaigns/who, /campaigns/:id (GET check, report, people, email; POST send, move, cancel, pause, resume, test, ask)
 *   /templates                 saved messages
 *   /email/designs             saved emails: their subject and design (PUT needs the `rev` it was opened with)
 *   GET /email/starters?lang, GET /email/products?search, GET|PUT /email/brand
 *   /email/sections            the ready sections and the ones people kept (GET ?lang, POST { name, row }, PUT { name }, DELETE)
 *   POST /email/read           { design, subject, preview } from elsewhere: as it would be saved, or what's wrong           write
 *   GET /email/versions?of, /email/versions/:id      an email as it was, a saved one's or a campaign's
 *   POST /email/pictures       a file, or { src, crop, turn, flip }: a picture's copy made for email                         write
 *   POST /email/preview        { doc, subject, preview, contact? }: a design as the email one person gets, and its checks   write
 *   POST /email/test           the same and { to }: sent to one address                                                     write
 */
const router = express.Router({ mergeParams: true });
const [view, write, send, setup] = (['view', 'write', 'send', 'setup'] as const).map(need);

const note = (req: any, text: string, name = 'Marketing', path = 'marketing') => recordProjectEvent({ req, model: 'Marketing', modelPath: path, document: req.project._id, name, text });

/* -------------------------------------------------------------- set-up */

// People who may set it up see it before anyone has a marketing role.
const either = (req: any, res: any, next: any) => need('setup')(req, { status: () => ({ json: () => need('view')(req, res, next) }) }, next);
router.get('/', either, handle(async (req: any) => marketingView(req)));
router.put('/', setup, handle(async (req: any) => {
	const out = await saveMarketing(req, req.body);
	note(req, 'changed the Marketing settings');
	return out;
}));
router.put('/sms', setup, handle(async (req: any) => {
	const out = await saveSmsAccount(req, req.body);
	note(req, `connected ${out.smsAccounts.find(a => a.gateway === req.body?.gateway)?.name || req.body?.own?.name || 'an SMS gateway'} for SMS`);
	return out;
}));
router.post('/sms/test', setup, handle(async (req: any) => testSmsAccount(req, req.body)));
router.post('/sms/confirm', setup, handle(async (req: any) => confirmSmsAccount(req, req.body)));
router.get('/sms/balance', either, handle(async () => balancesNow()));
router.get('/sms/country/:code', setup, handle(async (req: any) => countryRules(req.params.code)));
router.delete('/sms/:gateway', setup, handle(async (req: any) => {
	const name = (await marketingView(req)).smsAccounts.find(a => a.gateway === req.params.gateway)?.name;
	const out = await removeSmsAccount(req, req.params.gateway);
	note(req, `disconnected ${name || 'an SMS gateway'}`);
	return out;
}));
router.put('/mail', setup, handle(async (req: any) => {
	const out = await saveMailAccount(req, req.body);
	note(req, `chose ${(out.mail as any)?.email || 'an email account'} for marketing emails`);
	return out;
}));
router.post('/mail/test', setup, handle(async (req: any) => testMailAccount(req, req.body)));
router.get('/mail/domain', setup, handle(async (req: any) => mailDomain(req)));
router.get('/open', setup, handle(async () => openCampaigns()));
router.post('/on', setup, handle(async (req: any) => {
	const out = await turnOn(req);
	note(req, 'turned Marketing on');
	return out;
}));
router.post('/off', setup, handle(async (req: any) => {
	const out = await turnOff(req);
	note(req, 'turned Marketing off');
	return out;
}));
router.post('/remove', setup, handle(async (req: any) => {
	const out = await remove(req);
	note(req, 'removed Marketing');
	return out;
}));
router.delete('/data', setup, handle(async (req: any) => {
	const out = await deleteData(req);
	note(req, 'deleted all marketing data');
	return out;
}));

/* ------------------------------------------------ dashboard, calendar */

router.get('/dashboard', view, handle(async (req: any) => dashboard(req.project, req.query)));
router.get('/calendar', view, handle(async (req: any) => calendar(req.query)));

/* ------------------------------------------------------------ contacts */

router.get('/contacts', view, handle(async (req: any) => listContacts(req.query)));
router.get('/contacts/export.csv', write, async (req: any, res: any) => {
	try {
		note(req, 'exported the marketing contacts');
		await exportContacts(res);
	} catch (e: any) {
		console.error('contacts export:', e?.message);
		if (!res.headersSent) res.status(500).json({ message: 'The list couldn’t be made. Try again.' });
		else res.end();
	}
});
router.post('/contacts', write, handle(async (req: any) => saveContact(req, null, req.body)));
router.post('/contacts/import', write, handle(async (req: any) => importRows(req.body)));
router.post('/contacts/imported', write, handle(async (req: any) => {
	note(req, `imported ${Number(req.body?.people) || 0} contacts from ${String(req.body?.file || 'a file').slice(0, 120)}`);
	return { ok: true };
}));
router.post('/contacts/groups', write, handle(async (req: any) => moveContacts(req.body)));
router.post('/contacts/delete', write, handle(async (req: any) => {
	const out = await deleteContacts(req.body);
	note(req, `deleted ${out.deleted} marketing contact${out.deleted === 1 ? '' : 's'}`);
	return out;
}));
router.get('/contacts/:id', view, handle(async (req: any) => getContact(req.params.id)));
router.put('/contacts/:id', write, handle(async (req: any) => saveContact(req, req.params.id, req.body)));
router.post('/details', write, handle(async (req: any) => ({ keys: await addDetails(Array.isArray(req.body?.labels) ? req.body.labels.slice(0, 30) : []) })));

router.get('/sources', write, handle(async (req: any) => listSources(req.permissions)));
router.post('/sources', write, handle(async (req: any) => saveSource(req, req.body)));
router.post('/sources/:id/sync', write, handle(async (req: any) => syncNow(req, req.params.id)));
router.delete('/sources/:id', write, handle(async (req: any) => removeSource(req, req.params.id)));

/* -------------------------------------------------------------- groups */

router.get('/groups', view, handle(async () => listGroups()));
router.post('/groups/look', view, handle(async (req: any) => lookGroup(req.body)));
router.post('/groups', write, handle(async (req: any) => saveGroup(null, req.body)));
router.put('/groups/:id', write, handle(async (req: any) => saveGroup(req.params.id, req.body)));
router.delete('/groups/:id', write, handle(async (req: any) => deleteGroup(req.params.id)));

/* ----------------------------------------------------------- campaigns */

router.get('/campaigns', view, handle(async (req: any) => listCampaigns(req.query)));
router.post('/campaigns/who', view, handle(async (req: any) => whoOf({ channel: req.body?.channel, everyone: req.body?.everyone === true, groups: req.body?.groups || [], exclude: req.body?.exclude || [], skipRecent: req.body?.skipRecent !== false })));
router.post('/campaigns', write, handle(async (req: any) => createCampaign(req, req.body)));
router.get('/campaigns/:id', view, handle(async (req: any) => oneCampaign(await campaignOf(req.params.id))));
router.put('/campaigns/:id', write, handle(async (req: any) => saveCampaign(req, req.params.id, req.body)));
router.delete('/campaigns/:id', write, handle(async (req: any) => deleteCampaign(req.params.id)));
router.get('/campaigns/:id/check', view, handle(async (req: any) => checkCampaign(await campaignOf(req.params.id), req.project)));
router.get('/campaigns/:id/email', view, handle(async (req: any) => showEmail(req, req.params.id)));
router.get('/campaigns/:id/report', view, handle(async (req: any) => campaignReport(req.params.id)));
router.get('/campaigns/:id/people', view, handle(async (req: any) => campaignPeople(req.params.id, req.query)));
router.post('/campaigns/:id/test', write, handle(async (req: any) => testCampaign(req, req.params.id, req.body)));
router.post('/campaigns/:id/ask', write, handle(async (req: any) => askToSend(req, req.params.id)));
router.post('/campaigns/:id/send', send, handle(async (req: any) => {
	const c = await sendCampaign(req, req.params.id, req.body);
	note(req, `scheduled the ${isMail(c) ? 'email' : 'SMS'} campaign “${c.name}” to ${c.estimate?.people} people`, c.name, 'marketing/campaigns');
	return c;
}));
router.post('/campaigns/:id/move', send, handle(async (req: any) => moveCampaign(req.params.id, req.body)));
router.post('/campaigns/:id/cancel', send, handle(async (req: any) => {
	const c = await cancelCampaign(req, req.params.id);
	note(req, `${c.status === 'draft' ? 'cancelled' : 'stopped'} the ${isMail(c) ? 'email' : 'SMS'} campaign “${c.name}”`, c.name, 'marketing/campaigns');
	return c;
}));
router.post('/campaigns/:id/pause', send, handle(async (req: any) => pauseCampaign(req, req.params.id)));
router.post('/campaigns/:id/resume', send, handle(async (req: any) => resumeCampaign(req.params.id)));

router.get('/templates', view, handle(async () => listTemplates()));
router.post('/templates', write, handle(async (req: any) => saveTemplate(null, req.body)));
router.put('/templates/:id', write, handle(async (req: any) => saveTemplate(req.params.id, req.body)));
router.delete('/templates/:id', write, handle(async (req: any) => deleteTemplate(req.params.id)));

router.get('/email/designs', view, handle(async (req: any) => listDesigns(req.query)));
router.get('/email/designs/:id', view, handle(async (req: any) => getDesign(req.params.id)));
router.post('/email/designs', write, handle(async (req: any) => createDesign(req, req.body)));
router.put('/email/designs/:id', write, handle(async (req: any) => saveDesign(req, req.params.id, req.body)));
router.delete('/email/designs/:id', write, handle(async (req: any) => deleteDesign(req.params.id)));
router.get('/email/sections', view, handle(listSections));
router.post('/email/sections', write, handle(async (req: any) => keepSection(req, req.body)));
router.put('/email/sections/:id', write, handle(async (req: any) => nameSection(req.params.id, req.body)));
router.delete('/email/sections/:id', write, handle(async (req: any) => deleteSection(req.params.id)));
router.post('/email/read', write, handle(async (req: any) => readDesign(req.body)));
router.get('/email/versions', view, handle(async (req: any) => listVersions(req.query.of)));
router.get('/email/versions/:id', view, handle(async (req: any) => getVersion(req.params.id)));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } });
const oneFile = (req: any, res: any, next: any) => upload.single('image')(req, res, (e: any) => (e ? res.status(400).json({ message: e.code === 'LIMIT_FILE_SIZE' ? 'That picture is over 10 MB. Make it smaller first.' : 'The picture couldn’t be uploaded. Try again.' }) : next()));
router.post('/email/pictures', write, oneFile, handle(emailPicture));
router.get('/email/starters', view, handle(listStarters));
router.get('/email/products', write, handle(emailProducts));
router.get('/email/brand', view, handle(async (req: any) => brandView(req.project)));
router.put('/email/brand', write, handle(async (req: any) => saveBrand(req.project, req.body)));
router.post('/email/preview', write, handle(previewEmail));
router.post('/email/test', write, handle(testEmail));

export default router;
