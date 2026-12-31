import SMTPConnection from 'nodemailer/lib/smtp-connection/index.js';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { fromOf, mailProblem, smtpOptions, type MailConfig } from '../../mail.function.js';

/**
 * Sending many emails over one connection to a project's email server (docs/marketing/EMAIL_SMS.md §9, ES-13). Not
 * nodemailer's own `sendMail`: when a connection breaks, that can't say whether the email had already begun to leave, and
 * that's the difference between trying again and sending it twice (E14).
 */

export type Outcome =
	| { state: 'sent'; id: string }
	/** This person's address doesn't exist: they're never emailed again. */
	| { state: 'bounced'; reason: string }
	/** `ours`: the server turned the email down, not the person. */
	| { state: 'failed'; reason: string; ours: boolean }
	/** Their mail server says try again later. */
	| { state: 'later' }
	/** The account has sent as many as it may. */
	| { state: 'limit' }
	/** Nobody's can go out until the owner fixes something. */
	| { state: 'refused'; reason: string }
	/** Nothing left: it can be tried again. */
	| { state: 'unreached'; reason: string }
	/** It may have gone out. Never sent again. */
	| { state: 'unsure'; reason: string };

const FULL = /mailbox.{0,20}(full|quota|over)|over ?quota|\b[45]\.2\.2\b/i;
const LIMIT = /(daily|hourly|sending|rate|message|user|account|recipients?).{0,30}(limit|quota)|(limit|quota).{0,20}(exceeded|reached)|too many (messages|emails|recipients)|throttl|\b5\.4\.5\b|\b4\.7\.28\b/i;
const SIZE = /\bsize\b|too (big|large)|\b5\.3\.4\b/i;
const NOBODY = /\b5\.1\.(1|2|3|6|10)\b|(no such|unknown|invalid|bad) (user|recipient|mailbox|address|domain)|(user|recipient|mailbox|address|domain|account)( address)?( is)? (unknown|not found|unavailable|invalid|disabled|(does ?n[o’']t|does not) exist)|domain not found/i;
const OURS = /\b[45]\.7\.\d|relay|not (allowed|permitted|authori[sz]ed)|denied|authenticat|sender|spam|block(ed|list)|blacklist|policy|\b5\.1\.[78]\b/i;

/** What a server said, without the parts that differ for everyone, so the report can put the same answers together. */
const quote = (said: string) =>
	said
		.replace(/<?[^\s<>]+@[^\s<>]+>?/g, 'them')
		.replace(/\bhttps?:\/\/\S+/g, '')
		.replace(/\s*\S*\d[\w-]{7,}\S*/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 140);

/** What came of one email, from the server's answer. */
export const outcomeOf = (e: any): Outcome => {
	const said = String(e?.response || '');
	const code = Number(e?.responseCode) || Number(said.slice(0, 3)) || 0;
	if (FULL.test(said)) return { state: 'failed', reason: 'Their mailbox is full.', ours: false };
	if (LIMIT.test(said) && !SIZE.test(said)) return { state: 'limit' };
	if (e?.command === 'MAIL FROM') return code >= 500 || !code ? { state: 'refused', reason: `Your email server won’t send from this address: “${quote(said) || 'no reason given'}”` } : { state: 'unreached', reason: 'Your email server is busy.' };
	if (e?.code === 'EENVELOPE' && !code) return { state: 'bounced', reason: 'This isn’t an address that can get email.' };
	if (code === 421) return { state: 'unreached', reason: 'Your email server closed the connection.' };
	if (code < 500) return { state: 'later' };
	if (NOBODY.test(said)) return { state: 'bounced', reason: 'There’s no such address.' };
	return { state: 'failed', reason: `The email server said no: “${quote(said)}”`, ours: OURS.test(said) || e?.command === 'DATA' };
};

export type Letter = { to: string; subject: string; text: string; html: string; headers: Record<string, string> };
export type Line = { send: (m: Letter) => Promise<Outcome>; broken: () => boolean; close: () => void };

const written = (cfg: MailConfig, m: Letter) =>
	new Promise<{ raw: Buffer; envelope: any; id: string }>((resolve, reject) => {
		const node: any = new MailComposer({ from: fromOf(cfg), to: m.to, ...(cfg.replyTo && { replyTo: cfg.replyTo }), subject: m.subject.replace(/\s+/g, ' ').trim(), text: m.text, html: m.html, headers: m.headers }).compile();
		node.build((e: any, raw: Buffer) => (e ? reject(e) : resolve({ raw, envelope: node.getEnvelope(), id: node.messageId() })));
	});

/** A whole sentence: more is said after it. */
const problem = (e: any, cfg: MailConfig) => mailProblem(e, cfg).replace(/([^.!?”])$/, '$1.');

/** Connects and signs in; an Outcome when that can't be. */
export const openLine = (cfg: MailConfig): Promise<Line | Outcome> =>
	new Promise(resolve => {
		const conn = new SMTPConnection(smtpOptions(cfg) as any);
		let broken = false;
		const wrong = (e: any) => {
			broken = true;
			// A sign-in turned down for now ("try again later") isn't a wrong password. Said before closing, which is a break too.
			resolve({ state: e?.code === 'EAUTH' && !(e.responseCode < 500) ? 'refused' : 'unreached', reason: problem(e, cfg) });
			conn.close();
		};
		/** Whoever is waiting on the connection hears that it broke. */
		let onBreak: (e: any) => void = wrong;
		conn.on('error', (e: any) => {
			broken = true;
			onBreak(e);
		});
		conn.on('end', () => {
			broken = true;
			onBreak(new Error('Connection closed'));
		});

		const send = async (m: Letter): Promise<Outcome> => {
			const { raw, envelope, id } = await written(cfg, m);
			return new Promise<Outcome>(done => {
				let leaving = false;
				onBreak = e => done(leaving ? { state: 'unsure', reason: 'The email server stopped answering partway, so we can’t tell if it went out.' } : { state: 'unreached', reason: problem(e, cfg) });
				// Asked for the email only once the server has said yes to who it's from and to.
				const body: any = {
					pipe: (out: any) => {
						leaving = true;
						out.write(raw);
						out.end();
					},
				};
				conn.send(envelope, body, (e: any) => {
					if (!e) return done({ state: 'sent', id });
					// The library lets go of the email after a refusal too; that isn't leaving.
					if (!e.responseCode && e.code !== 'EENVELOPE') return onBreak(e);
					const out = outcomeOf(e);
					// Ready for the next person.
					onBreak = () => done(out);
					conn.reset((x: any) => {
						if (x) broken = true;
						done(out);
					});
				});
			}).finally(() => {
				onBreak = () => undefined;
			});
		};
		const ready = () => {
			onBreak = () => undefined;
			resolve({ send, broken: () => broken, close: () => conn.quit() });
		};
		conn.connect((e: any) => {
			if (e) return wrong(e);
			if (!cfg.username || !(conn as any).allowsAuth) return ready();
			conn.login({ user: cfg.username, credentials: { user: cfg.username, pass: cfg.password } } as any, (x: any) => (x ? wrong(x) : ready()));
		});
	});
