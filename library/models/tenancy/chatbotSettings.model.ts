import mongoose, { Schema } from 'mongoose';
import { tenantScoped } from '../../functions/tenantScope.function.js';

/** The AIs a chatbot can run on (docs/chatbot D3). */
/** `runpod` is Mint's own Qwen on RunPod serverless (providers.ts): no project key, it uses the server's RUNPOD_API_KEY. */
/** `hades` = Hades AI, Hades projects only (library/functions/chatbot/hadesAi). */
export const CHATBOT_PROVIDERS = ['anthropic', 'openai', 'gemini', 'runpod', 'hades'] as const;

/**
 * A project's chatbot (docs/chatbot): which AI and model, the project's own API key, how the bot behaves and what it
 * reads besides its knowledge articles. One per project. The key is sealed (lib/crypto/secret.ts) and never read back:
 * the panel only learns its last 4 characters. Works only while the super admin has the project's `chatbotEnabled` on.
 */
const source = new Schema(
	{
		/** One of the project's own models, by route. */
		route: { type: String, trim: true, required: true, maxlength: 120 },
		/** What to call these records in the bot's knowledge ("Packages"). Empty: the model's title. */
		label: { type: String, trim: true, maxlength: 120, default: '' },
		/** The fields the bot reads. Empty: every text, number, select and date field. */
		fields: { type: [String], default: [] },
		/** At most this many records, newest first. */
		limit: { type: Number, min: 1, max: 300, default: 100 },
		/**
		 * Which records: `all` (newest first, up to `limit`), `only` the ones in `records`, or every one `except`
		 * them — a project, a client or a single record left out of (or kept in) what the AI reads.
		 */
		mode: { type: String, enum: ['all', 'only', 'except'], default: 'all' },
		records: { type: [String], default: [] },
	},
	{ _id: false }
);

const schema = new Schema<any>(
	{
		/** Answering or not. Off: the public endpoints answer the fallback message and save nothing. */
		live: { type: Boolean, default: false },
		provider: { type: String, enum: CHATBOT_PROVIDERS, default: 'anthropic' },
		model: { type: String, trim: true, maxlength: 120, default: 'claude-haiku-5-5' },
		apiKey: { type: String, select: false, default: '' },
		apiKeyLast4: { type: String, default: '' },
		/** The bot's name and its first message in a website chat. */
		name: { type: String, trim: true, maxlength: 80, default: 'Hades' },
		greeting: { type: String, trim: true, maxlength: 500, default: '' },
		/** What the bot is for and how it talks — added to Mint's own rules. */
		instructions: { type: String, trim: true, maxlength: 20000, default: '' },
		/** What people get when the bot can't answer (no key, the AI failing, turned off). */
		fallback: { type: String, trim: true, maxlength: 1000, default: 'Thanks for your message! Our team will get back to you soon.' },
		/** Ask interested people for a name and phone or email, and save them as leads (D6). */
		collectLeads: { type: Boolean, default: true },
		/** Hours the bot stays quiet in a chat after the team writes in it (D7). */
		pauseHours: { type: Number, min: 0, max: 168, default: 12 },
		/** The most bot replies a day, across all chats — a brake on the project's AI bill. */
		dailyLimit: { type: Number, min: 1, max: 100000, default: 500 },
		/** Records of the project's own models the bot reads (D5). */
		sources: { type: [source], default: [] },
		/** Websites the bot reads, every page in their sitemaps (CB-06): "https://www.example.com". */
		websites: { type: [String], default: [] },
		/**
		 * The mint-chat Worker Mint put into the owner's Cloudflare account (CB-13, chatCloudflare.function.ts): account,
		 * zone, site, script, routes, version, the token sealed, the last check. Never read back to the panel.
		 */
		cloudflare: { type: Schema.Types.Mixed, select: false },
		/** The chat bubble chat.js draws on a website (CB-09). */
		bubble: {
			/** Off: chat.js draws nothing (the site's own chat box may still call the API). */
			show: { type: Boolean, default: true },
			color: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '#111111' },
			position: { type: String, enum: ['right', 'left'], default: 'right' },
			/** Words beside the round button ("Chat with us"); empty: the button alone. */
			label: { type: String, trim: true, maxlength: 40, default: '' },
			/** Seconds after a page opens before the chat opens by itself, the first time only; 0: never. */
			openAfter: { type: Number, min: 0, max: 600, default: 0 },
			/** The launcher's picture: '' / 'hades' is Hades' own mark. */
			icon: { type: String, enum: ['', 'hades', 'bubble', 'round', 'dots', 'sparkle', 'headset', 'smile', 'help'], default: '' },
			/** The chat's typeface: '' keeps Inter Tight with mono labels. */
			font: { type: String, enum: ['', 'system', 'serif', 'rounded', 'mono'], default: '' },
			/** How round the chat box, button, messages and fields are. */
			radius: { type: String, enum: ['square', 'slight', 'rounded', 'pill'], default: 'square' },
		},

		/*
		 * The social bot (docs/chatbot, Social bot tab): the bot answering on the project's Facebook Page (Messenger)
		 * and its linked Instagram account, through the project's own Meta app. Meta calls Mint's webhook
		 * (/public/meta/<project id>, routes-public/meta.ts); the bot answers with the Page token. The secret and the
		 * token are sealed and never read back — the panel sees their last 4.
		 */
		/** The Meta app's id: tells the bot's own replies (echoes) apart from the team writing in Meta Business Suite. */
		metaAppId: { type: String, trim: true, maxlength: 40, default: '' },
		/** The Meta app's secret: Meta signs every webhook call with it. */
		metaAppSecret: { type: String, select: false, default: '' },
		metaAppSecretLast4: { type: String, default: '' },
		/** A Page access token (Messenger and Instagram replies), and the Page it belongs to. */
		metaPageToken: { type: String, select: false, default: '' },
		metaPageTokenLast4: { type: String, default: '' },
		metaPageId: { type: String, default: '' },
		metaPageName: { type: String, default: '' },
		/** What Meta must send when it checks the webhook — made by Mint, shown in the panel. */
		metaVerifyToken: { type: String, default: '' },
		/** Which channels the bot answers on. */
		metaMessenger: { type: Boolean, default: true },
		metaInstagram: { type: Boolean, default: true },
		/** The last call from Meta, and the last thing that went wrong, for the panel's status. */
		metaLastEventAt: { type: Date },
		metaLastError: { type: String, default: '' },
		metaLastErrorAt: { type: Date },
		/*
		 * WhatsApp through the project's own Meta app (docs/social-connect/WHATSAPP.md W11): Meta calls
		 * /public/whatsapp/<project id>, signed with the app's secret; the bot answers with a permanent System User token
		 * for the phone number. Secret and token sealed, never read back.
		 */
		waAppId: { type: String, trim: true, maxlength: 40, default: '' },
		waAppSecret: { type: String, select: false, default: '' },
		waAppSecretLast4: { type: String, default: '' },
		waToken: { type: String, select: false, default: '' },
		waTokenLast4: { type: String, default: '' },
		waPhoneNumberId: { type: String, default: '' },
		waWabaId: { type: String, default: '' },
		waNumber: { type: String, default: '' },
		waName: { type: String, default: '' },
		waVerifyToken: { type: String, default: '' },
		waOn: { type: Boolean, default: true },
		waLastEventAt: { type: Date },
		waLastError: { type: String, default: '' },
		waLastErrorAt: { type: Date },
		/*
		 * The voice agent (docs/voice): visitors talk to the bot with the project's own speech keys. `on` is the owner's
		 * switch; it only takes effect while both roles have a provider that is `browser` or has a key that passed its test
		 * (voice/index.ts `ready`). Providers are '' (none), 'browser' (free) or one of VOICE_PROVIDERS.
		 */
		voice: {
			on: { type: Boolean, default: false },
			hear: {
				provider: { type: String, trim: true, maxlength: 20, default: '' },
				model: { type: String, trim: true, maxlength: 80, default: '' },
				/** 'auto' or a code like en, bn, hi, ar. */
				language: { type: String, trim: true, maxlength: 12, default: 'auto' },
			},
			speak: {
				provider: { type: String, trim: true, maxlength: 20, default: '' },
				model: { type: String, trim: true, maxlength: 80, default: '' },
				voice: { type: String, trim: true, maxlength: 120, default: '' },
				voiceName: { type: String, trim: true, maxlength: 120, default: '' },
			},
			/** Minutes a day across all visitors (heard + spoken) — a brake on the owner's speech bill. */
			dailyMinutes: { type: Number, min: 1, max: 1440, default: 60 },
		},
		/** Per provider: { key (sealed), last4, region?, ok, checkedAt, error }. Never read back to the panel. */
		voiceKeys: { type: Schema.Types.Mixed, select: false },
		/*
		 * The Hades panel (docs/hades-panel D6, HD-04): how far the setup got, and step 1's "Your business" — read from
		 * the website (POST hades/site-read) and corrected by the owner. Any project may have it; a Hades always does.
		 */
		hades: {
			setup: {
				step: { type: Number, min: 1, max: 7, default: 1 },
				done: {
					business: { type: Boolean, default: false },
					agent: { type: Boolean, default: false },
					knowledge: { type: Boolean, default: false },
					skills: { type: Boolean, default: false },
					power: { type: Boolean, default: false },
					test: { type: Boolean, default: false },
					install: { type: Boolean, default: false },
				},
				liveAt: { type: Date },
			},
			business: {
				name: { type: String, trim: true, maxlength: 120, default: '' },
				about: { type: String, trim: true, maxlength: 1000, default: '' },
				website: { type: String, trim: true, maxlength: 300, default: '' },
				/** "I don't have a website". */
				noWebsite: { type: Boolean, default: false },
				emails: { type: [String], default: [] },
				phones: { type: [String], default: [] },
				address: { type: String, trim: true, maxlength: 300, default: '' },
				hours: { type: String, trim: true, maxlength: 500, default: '' },
				languages: { type: [String], default: [] },
				/** Pages Hades will read from the website (its sitemap, capped as the reader caps it). */
				pages: { type: Number, min: 0, default: 0 },
				readAt: { type: Date },
			},
			/** How Hades learns the website (HD-33): its pages word for word, or the AI's notes on them. */
			siteMode: { type: String, enum: ['pages', 'analysis'], default: 'pages' },
			/** The last AI analysis: { status running|done|failed, website, startedAt, doneAt, pages, progress, provider,
			 *  model, billing credits|own|free, usage, apiCostUsd, credits, milliCredits, pricingVersion, text, error }. */
			siteAnalysis: { type: Schema.Types.Mixed },
		},
		updatedBy: { type: Schema.Types.ObjectId, ref: 'TenantUser' },
	},
	{ timestamps: true }
);

schema.plugin(tenantScoped);
schema.index({ organization: 1, project: 1 }, { unique: true });

export default mongoose.model<any>('ChatbotSettings', schema, 'chatbotsettings');
