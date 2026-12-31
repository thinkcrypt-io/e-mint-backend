import SiteWidgets from '../models/tenancy/siteWidgets.model.js';
import { runInScope } from './tenantScope.function.js';
import { loadSite } from './siteConfig.function.js';
import { TenancyError } from './tenancy.function.js';
import { loadShop } from './shop.function.js';
import { signInRoles } from './authMapping.function.js';
import { checkSignUp } from './marketing/signup.js';
import { settingsOf } from './marketing/common.js';

/**
 * Site widgets (docs/widgets): what each widget accepts, a project's settings
 * merged over the defaults, and what a site's `mint.js` is told. One list
 * (`WIDGET_TYPES`) drives the panel's form, the checks on save and the public
 * config — a widget added here shows up everywhere.
 */

export type WidgetOption = {
	key: string;
	label: string;
	/** group: a Marketing group filled by hand, by its id. */
	kind: 'select' | 'boolean' | 'text' | 'number' | 'group';
	options?: { value: string; label: string }[];
	default: any;
	help: string;
	min?: number;
	max?: number;
	/** For the server alone: never told to the website. */
	private?: boolean;
};
export type WidgetText = { key: string; label: string; default: string; private?: boolean };
export type WidgetType = {
	name: string;
	title: string;
	/** One line on what the visitor sees. */
	summary: string;
	/** A few sentences: what it does, what it needs. */
	description: string;
	/** The user guide's anchor. */
	guide: string;
	options: WidgetOption[];
	texts: WidgetText[];
	/** The HTML that places it on a page (the loader script goes once per page). */
	snippet: string;
	/** Only this kind of project has it (the Search widget: e-commerce stores). */
	only?: 'ecommerce';
};

export const WIDGET_TYPES: Record<string, WidgetType> = {
	login: {
		name: 'login',
		title: 'Login & account',
		summary: 'Sign in and create an account; once signed in, the visitor’s name and a sign-out link.',
		description:
			'Customers sign up and sign in to the project’s customer accounts — the same ones the public API’s signed-in endpoints use. Shown as a card, or as a button that opens one. The page’s own code gets Mint.auth (the customer, their token, sign in / out) to call signed-in endpoints.',
		guide: 'login',
		options: [
			{
				key: 'layout',
				label: 'Layout',
				kind: 'select',
				options: [
					{ value: 'card', label: 'A card on the page' },
					{ value: 'button', label: 'A button that opens the card' },
				],
				default: 'card',
				help: 'A button suits a header; a card suits an account page.',
			},
			{
				key: 'startWith',
				label: 'Opens on',
				kind: 'select',
				options: [
					{ value: 'signin', label: 'Sign in' },
					{ value: 'signup', label: 'Create an account' },
				],
				default: 'signin',
				help: 'Which form shows first.',
			},
			{ key: 'allowSignUp', label: 'Let visitors create accounts', kind: 'boolean', default: true, help: 'Off: only people who already have an account can sign in.' },
			{ key: 'askPhone', label: 'Ask for a phone number on sign-up', kind: 'boolean', default: false, help: 'Optional for the visitor. Kept with the account and copied to your customer model’s phone field.' },
			{
				key: 'customerRole',
				label: 'Customer role (this login)',
				kind: 'text',
				default: '',
				help: 'Empty: one login for everyone. A customer role (e.g. seller): this login only lets that role sign in, and its sign-up makes that role — when people may sign up as it. On one page only: data-customer-role="seller".',
			},
			{
				key: 'allowReset',
				label: 'Show “Forgot your password?”',
				kind: 'boolean',
				default: true,
				help: 'Emails a link to choose a new one, from your project’s email (Project → Email). Without an email account set up, visitors are told it can’t be sent.',
			},
		],
		texts: [
			{ key: 'signInTitle', label: 'Sign-in title', default: 'Sign in' },
			{ key: 'signUpTitle', label: 'Sign-up title', default: 'Create your account' },
			{ key: 'signInButton', label: 'Sign-in button', default: 'Sign in' },
			{ key: 'signUpButton', label: 'Sign-up button', default: 'Create account' },
			{ key: 'toSignUp', label: 'Link to sign up', default: 'New here? Create an account' },
			{ key: 'toSignIn', label: 'Link to sign in', default: 'Have an account? Sign in' },
			{ key: 'signedIn', label: 'Signed in ({name} is their name)', default: 'Signed in as {name}' },
			{ key: 'signOut', label: 'Sign-out link', default: 'Sign out' },
			{ key: 'openButton', label: 'Button (button layout)', default: 'Sign in' },
			{ key: 'forgotLink', label: 'Forgot-password link', default: 'Forgot your password?' },
			{ key: 'forgotTitle', label: 'Forgot-password title', default: 'Reset your password' },
			{ key: 'forgotButton', label: 'Send-link button', default: 'Email me a link' },
			{ key: 'forgotSent', label: 'After the link is sent', default: 'If there’s an account for that email, a link to choose a new password is on its way. Check your inbox.' },
			{ key: 'resetTitle', label: 'New-password title', default: 'Choose a new password' },
			{ key: 'resetButton', label: 'Save-password button', default: 'Save password' },
			{ key: 'backToSignIn', label: 'Back to sign in', default: 'Back to sign in' },
			{ key: 'roleNote', label: 'Under the title, on a role login ({role} is the role)', default: 'For {role} accounts' },
		],
		snippet: '<div data-mint="login"></div>',
	},
	cart: {
		name: 'cart',
		title: 'Cart',
		summary: 'Add-to-cart buttons on any product, a cart button with a count, and a cart drawer with quantities and the subtotal.',
		description:
			'Put data-mint-add="<product id>" on any button and it adds that product; products with variants ask which one. Guests’ carts are kept in their browser and join their account when they sign in, so a cart follows them between devices. Prices, stock and the subtotal always come from your catalogue — never from the page. Needs the Shop set up first (above).',
		guide: 'cart',
		options: [
			{
				key: 'layout',
				label: 'Layout',
				kind: 'select',
				options: [
					{ value: 'button', label: 'A cart button that opens a drawer' },
					{ value: 'page', label: 'The cart itself, on the page' },
				],
				default: 'button',
				help: 'A button suits a header; the cart itself suits a /cart page.',
			},
			{ key: 'checkoutUrl', label: 'Checkout page', kind: 'text', default: '', help: 'Where the Checkout button goes, e.g. /checkout. Empty: no Checkout button yet (the checkout widget is coming).' },
			{ key: 'openOnAdd', label: 'Open the cart when something’s added', kind: 'boolean', default: true, help: 'Off: a short “Added” message instead.' },
		],
		texts: [
			{ key: 'button', label: 'Cart button', default: 'Cart' },
			{ key: 'title', label: 'Cart title', default: 'Your cart' },
			{ key: 'empty', label: 'Empty cart', default: 'Your cart is empty.' },
			{ key: 'subtotal', label: 'Subtotal', default: 'Subtotal' },
			{ key: 'note', label: 'Under the subtotal', default: 'Delivery and any discount are worked out at checkout.' },
			{ key: 'checkout', label: 'Checkout button', default: 'Checkout' },
			{ key: 'remove', label: 'Remove link', default: 'Remove' },
			{ key: 'added', label: 'Added message', default: 'Added to your cart' },
			{ key: 'choose', label: 'Variant picker title', default: 'Choose one' },
			{ key: 'addButton', label: 'Variant picker button', default: 'Add to cart' },
			{ key: 'soldOut', label: 'Sold out', default: 'Sold out' },
			{ key: 'limited', label: 'Fewer in stock ({count} is how many)', default: 'Only {count} left — quantity changed' },
			{ key: 'unavailable', label: 'No longer sold', default: 'No longer available' },
		],
		snippet: '<div data-mint="cart"></div>\n<button data-mint-add="PRODUCT_ID">Add to cart</button>',
	},
	checkout: {
		name: 'checkout',
		title: 'Checkout',
		summary: 'The buyer’s details and delivery address, the order summary, and Pay — then the payment provider’s own secure page.',
		description:
			'Put it on your checkout page. It shows what’s in the cart at your catalogue’s prices, asks for the details you choose, and sends the buyer to pay on Stripe’s page (or another provider you switch on in Payments). The order is written in your orders model as waiting for payment, and only the provider’s confirmation marks it paid. Needs the Shop’s orders set up and a way to pay switched on.',
		guide: 'checkout',
		options: [
			{ key: 'askPhone', label: 'Ask for a phone number', kind: 'boolean', default: true, help: 'Couriers often need one.' },
			{ key: 'askAddress', label: 'Ask for a delivery address', kind: 'boolean', default: true, help: 'Off for things that aren’t delivered (services, downloads).' },
			{ key: 'askNote', label: 'Let buyers add a note', kind: 'boolean', default: false, help: 'Delivery instructions, a gift message.' },
			{ key: 'requireSignIn', label: 'Buyers must have an account', kind: 'boolean', default: false, help: 'Off: guests pay with just an email; signing in is offered.' },
		],
		texts: [
			{ key: 'title', label: 'Title', default: 'Checkout' },
			{ key: 'details', label: 'Details heading', default: 'Your details' },
			{ key: 'address', label: 'Address heading', default: 'Delivery address' },
			{ key: 'summary', label: 'Summary heading', default: 'Your order' },
			{ key: 'pay', label: 'Pay button ({amount} is the total)', default: 'Pay {amount}' },
			{ key: 'empty', label: 'Empty cart', default: 'Your cart is empty.' },
			{ key: 'changed', label: 'Cart changed', default: 'Some things in your cart changed — check them, then pay.' },
			{ key: 'signIn', label: 'Sign-in needed', default: 'Sign in to check out.' },
			{ key: 'secure', label: 'Under the button', default: 'You’ll pay on a secure page and come back here.' },
		],
		snippet: '<div data-mint="checkout"></div>',
	},
	thanks: {
		name: 'thanks',
		title: 'Thank-you page',
		summary: 'After paying: the order number and what was bought once the payment is confirmed.',
		description:
			'Put it on the page buyers come back to after paying (your Payments settings say which — /thank-you by default). It reads the payment’s reference from the address and waits for the provider’s confirmation, which usually takes a second or two.',
		guide: 'thanks',
		options: [{ key: 'continueUrl', label: 'Keep shopping link', kind: 'text', default: '/', help: 'Where the “Keep shopping” link goes.' }],
		texts: [
			{ key: 'title', label: 'Title', default: 'Thank you!' },
			{ key: 'paid', label: 'Paid ({code} is the order number)', default: 'Your payment is confirmed — order {code}.' },
			{ key: 'waiting', label: 'Waiting', default: 'Confirming your payment…' },
			{ key: 'failed', label: 'Not paid', default: 'The payment didn’t go through. Nothing was charged — try again from your cart.' },
			{ key: 'missing', label: 'No payment found', default: 'We couldn’t find this payment.' },
			{ key: 'continue', label: 'Keep shopping link', default: 'Keep shopping' },
		],
		snippet: '<div data-mint="thanks"></div>',
	},
	orders: {
		name: 'orders',
		title: 'My orders',
		summary: 'A signed-in customer’s orders: number, date, status, total and what was in each.',
		description: 'For an account page. Customers see only their own orders, with the status your team sets in the panel (Paid, Packed, Shipped…). Needs the Shop’s orders set up.',
		guide: 'orders',
		options: [],
		texts: [
			{ key: 'title', label: 'Title', default: 'My orders' },
			{ key: 'empty', label: 'No orders', default: 'No orders yet.' },
			{ key: 'signIn', label: 'Signed out', default: 'Sign in to see your orders.' },
		],
		snippet: '<div data-mint="orders"></div>',
	},
	signup: {
		name: 'signup',
		title: 'Sign-up form',
		summary: 'Visitors leave their email or phone number to hear from you, and become contacts in Marketing.',
		description:
			'For “Get our offers and news” in your footer, on a landing page, or behind a button. Everyone who signs up is a contact in Marketing, in the group you choose, ready for your next campaign. Marketing has to be on.',
		guide: 'signup',
		options: [
			{
				key: 'layout',
				label: 'Layout',
				kind: 'select',
				options: [
					{ value: 'card', label: 'A card on the page' },
					{ value: 'line', label: 'One line, for a footer' },
					{ value: 'button', label: 'A button that opens the card' },
				],
				default: 'card',
				help: 'You can use different ones in different places.',
			},
			{
				key: 'ask',
				label: 'Ask for',
				kind: 'select',
				options: [
					{ value: 'email', label: 'Their email' },
					{ value: 'phone', label: 'Their phone number' },
					{ value: 'both', label: 'Email and phone (one is enough)' },
				],
				default: 'email',
				help: 'Ask only for what you’ll use: email for emails, a phone number for SMS.',
			},
			{ key: 'askName', label: 'Ask for their name', kind: 'boolean', default: true, help: 'So a message can start with “Hi Rahim”. They can leave it empty.' },
			{ key: 'group', label: 'Put them in a group', kind: 'group', default: '', help: 'Then you can send to just the people who signed up here.', private: true },
			{
				key: 'confirm',
				label: 'Ask them to confirm by email',
				kind: 'boolean',
				default: true,
				help: 'They get an email with a button, and get your campaigns once they press it. It keeps out mistyped and made-up addresses. Phone numbers aren’t confirmed.',
				private: true,
			},
			{ key: 'tickBox', label: 'Make them tick a box to agree', kind: 'boolean', default: false, help: 'Some countries ask for it. Without it, the line about your messages is shown under the form.' },
		],
		texts: [
			{ key: 'title', label: 'Title', default: 'Get our offers and news' },
			{ key: 'agree', label: 'What they agree to', default: 'We’ll send you offers and news. You can stop any time.' },
			{ key: 'button', label: 'Button', default: 'Sign up' },
			{ key: 'openButton', label: 'Button that opens the card', default: 'Get our offers' },
			{ key: 'name', label: 'Name', default: 'Name (optional)' },
			{ key: 'email', label: 'Email', default: 'Email' },
			{ key: 'phone', label: 'Phone', default: 'Phone number' },
			{ key: 'thanks', label: 'When they’ve signed up', default: 'Thank you! You’re on the list.' },
			{ key: 'check', label: 'When they have to confirm', default: 'Almost done. We sent you an email: press the button in it to finish.' },
			{ key: 'confirmSubject', label: 'The email: subject', default: 'Please confirm your email address', private: true },
			{ key: 'confirmText', label: 'The email: message ({business} is your name)', default: 'Press the button to get offers and news from {business}.', private: true },
			{ key: 'confirmButton', label: 'The email: button', default: 'Yes, sign me up', private: true },
		],
		snippet: '<div data-mint="signup"></div>',
	},
	search: {
		name: 'search',
		title: 'Search',
		summary: 'The store’s search: a header icon or box with suggestions as you type, and a results page with filters.',
		description:
			'Shoppers search your store the way your panel’s Search is set up — typos, Banglish, synonyms, your search rules. As they type they see matching products, categories and popular searches; Enter opens the results page, with filters (category, brand, price, sizes and colours, in stock, on sale), sort and pages. Words like “red under 500” become filters they can remove. Clicks, adds to the bag and orders are counted in Search → Insights. Place an icon or box in your header, and the results layout on your search page. Only for e-commerce stores.',
		guide: 'search',
		only: 'ecommerce',
		options: [
			{
				key: 'layout',
				label: 'Layout',
				kind: 'select',
				options: [
					{ value: 'icon', label: 'An icon that opens the search' },
					{ value: 'box', label: 'A search box' },
					{ value: 'results', label: 'The results page' },
				],
				default: 'icon',
				help: 'An icon or a box for the header; the results layout for your search page. Set it per place with data-layout="results".',
			},
			{ key: 'resultsUrl', label: 'Results page', kind: 'text', default: '/search', help: 'Where Enter takes the shopper — the page with the results layout on it (?q= is added).' },
			{ key: 'productUrl', label: 'Product address', kind: 'text', default: '/products/{slug}', help: 'Where a result opens. {slug} and {id} are filled in.' },
			{ key: 'perPage', label: 'Results per page', kind: 'number', default: 24, min: 4, max: 60, help: 'How many products each page of results shows.' },
			{ key: 'showFilters', label: 'Show filters', kind: 'boolean', default: true, help: 'Category, brand, price, options, in stock and on sale beside the results.' },
		],
		texts: [
			{ key: 'placeholder', label: 'Box hint', default: 'Search the store' },
			{ key: 'button', label: 'Icon’s label', default: 'Search' },
			{ key: 'title', label: 'Results title', default: 'Results for “{q}”' },
			{ key: 'count', label: 'How many', default: '{count} found' },
			{ key: 'noResults', label: 'Nothing found', default: 'Nothing matches “{q}”.' },
			{ key: 'showing', label: 'Searched instead', default: 'Showing results for “{q}”' },
			{ key: 'relaxed', label: 'Close matches', default: 'Nothing matched all of that — these come close.' },
			{ key: 'meaning', label: 'Close in meaning', default: 'Nothing matched “{q}” word for word — these are close in meaning.' },
			{ key: 'didYouMean', label: 'Did you mean', default: 'Did you mean' },
			{ key: 'fallback', label: 'Instead', default: 'You might like these instead' },
			{ key: 'popular', label: 'Popular searches', default: 'Popular searches' },
			{ key: 'queries', label: 'Searches heading', default: 'Searches' },
			{ key: 'products', label: 'Products heading', default: 'Products' },
			{ key: 'categories', label: 'Categories heading', default: 'Categories' },
			{ key: 'seeAll', label: 'See all', default: 'See all results' },
			{ key: 'filters', label: 'Filters', default: 'Filters' },
			{ key: 'clear', label: 'Clear filters', default: 'Clear all' },
			{ key: 'sort', label: 'Sort', default: 'Sort' },
			{ key: 'relevance', label: 'Best match', default: 'Best match' },
			{ key: 'popularSort', label: 'Most popular', default: 'Most popular' },
			{ key: 'priceLow', label: 'Price, low to high', default: 'Price: low to high' },
			{ key: 'priceHigh', label: 'Price, high to low', default: 'Price: high to low' },
			{ key: 'newest', label: 'Newest', default: 'Newest' },
			{ key: 'price', label: 'Price filter', default: 'Price' },
			{ key: 'category', label: 'Category filter', default: 'Category' },
			{ key: 'brand', label: 'Brand filter', default: 'Brand' },
			{ key: 'inStock', label: 'In stock', default: 'In stock' },
			{ key: 'onSale', label: 'On sale', default: 'On sale' },
			{ key: 'outOfStock', label: 'Out of stock', default: 'Out of stock' },
			{ key: 'sale', label: 'Sale badge', default: 'Sale' },
			{ key: 'more', label: 'Next page', default: 'Next' },
			{ key: 'back', label: 'Previous page', default: 'Previous' },
			{ key: 'loading', label: 'Loading', default: 'Searching…' },
			{ key: 'close', label: 'Close', default: 'Close' },
		],
		snippet: '<div data-mint="search"></div>',
	},
};

export const THEME_DEFAULTS = { primaryColor: '', fontFamily: '', radius: 10, colorMode: 'auto' };
const COLOR_MODES = ['auto', 'light', 'dark'];
const HEX = /^#[0-9a-f]{6}$/i;

/** The panel's view of every widget: what it is and what can be set. */
export const widgetCatalog = (project?: any, marketing = true) => Object.values(WIDGET_TYPES).filter(t => (!t.only || !project || project.type === t.only) && (marketing || t.name !== 'signup'));

/**
 * A widget's settings as used: saved values over the defaults, unknown keys
 * gone. `added`: the project put it on its Widgets screen (W-24) — a widget
 * switched on before that existed counts as added. Only an added widget can
 * be on.
 */
const mergeWidget = (type: WidgetType, saved: any = {}) => {
	const added = saved?.added === true || saved?.enabled === true;
	return {
		added,
		enabled: added && saved?.enabled === true,
		addedAt: added && saved?.addedAt ? saved.addedAt : null,
		options: Object.fromEntries(type.options.map(o => [o.key, cleanOption(o, saved?.options?.[o.key])])),
		texts: Object.fromEntries(type.texts.map(t => [t.key, typeof saved?.texts?.[t.key] === 'string' && saved.texts[t.key].trim() ? saved.texts[t.key].trim().slice(0, 200) : t.default])),
	};
};

/** One option's value, or its default when it doesn't fit. */
const cleanOption = (o: WidgetOption, v: any) => {
	if (v === undefined || v === null) return o.default;
	if (o.kind === 'boolean') return typeof v === 'boolean' ? v : o.default;
	if (o.kind === 'select') return o.options?.some(x => x.value === v) ? v : o.default;
	if (o.kind === 'group') return /^[0-9a-f]{24}$/i.test(String(v)) ? String(v) : o.default;
	if (o.kind === 'number') {
		const n = Number(v);
		return Number.isFinite(n) ? Math.min(o.max ?? n, Math.max(o.min ?? n, n)) : o.default;
	}
	return typeof v === 'string' ? v.trim().slice(0, 300) : o.default;
};

const cleanTheme = (t: any = {}) => ({
	primaryColor: HEX.test(t?.primaryColor || '') ? t.primaryColor : '',
	fontFamily: typeof t?.fontFamily === 'string' ? t.fontFamily.replace(/[;{}<>]/g, '').trim().slice(0, 120) : '',
	radius: Number.isFinite(Number(t?.radius)) ? Math.min(24, Math.max(0, Math.round(Number(t.radius)))) : THEME_DEFAULTS.radius,
	colorMode: COLOR_MODES.includes(t?.colorMode) ? t.colorMode : 'auto',
});

const scopeOf = (project: any) => ({ organization: project.organization, project: project._id });

/** Every widget's settings (defaults where nothing's saved) and the theme. */
export const loadWidgets = async (project: any) => {
	const doc: any = await runInScope(scopeOf(project), () => SiteWidgets.findOne({}).lean());
	return {
		widgets: Object.fromEntries(Object.values(WIDGET_TYPES).map(t => [t.name, mergeWidget(t, doc?.widgets?.[t.name])])),
		theme: cleanTheme(doc?.theme || THEME_DEFAULTS),
		updatedAt: doc?.updatedAt || null,
	};
};

/**
 * Saves what's sent — per widget (added, enabled, options, texts) and the
 * theme — over what's there. Unknown widgets are refused; unknown options and
 * texts are dropped; values that don't fit fall back to the default.
 * `added: false` removes a widget: it goes back to its defaults and off.
 */
export const saveWidgets = async (project: any, body: any) => {
	const current = await loadWidgets(project);
	const widgets: any = { ...current.widgets };
	for (const [name, patch] of Object.entries<any>(body?.widgets || {})) {
		const type = WIDGET_TYPES[name];
		if (!type) throw new TenancyError(400, `There's no “${name}” widget — the widgets are ${Object.keys(WIDGET_TYPES).join(', ')}.`);
		const was = widgets[name];
		if (patch?.added === false) {
			widgets[name] = mergeWidget(type, {});
			continue;
		}
		const added = patch?.added === true || patch?.enabled === true || was.added;
		widgets[name] = mergeWidget(type, {
			added,
			addedAt: was.addedAt || (added ? new Date() : null),
			enabled: typeof patch?.enabled === 'boolean' ? patch.enabled : was.enabled,
			options: { ...was.options, ...(patch?.options || {}) },
			texts: { ...was.texts, ...(patch?.texts || {}) },
		});
	}
	const switchedOn = (n: string) => widgets[n]?.enabled && !current.widgets[n]?.enabled;
	if (['cart', 'checkout', 'thanks', 'orders'].some(switchedOn)) {
		const shop = await loadShop(project);
		if (!shop) throw new TenancyError(400, 'Set up the Shop first — which model holds your products and what its fields mean — then switch the cart on.', 'shop_not_set_up');
		if (['checkout', 'thanks', 'orders'].some(switchedOn) && !shop.order)
			throw new TenancyError(400, 'Set up Orders in the Shop first — where checkout writes orders.', 'orders_not_set_up');
	}
	for (const t of Object.values(WIDGET_TYPES))
		if (t.only && widgets[t.name]?.added && !current.widgets[t.name]?.added && project.type !== t.only)
			throw new TenancyError(400, `The ${t.title} widget is for e-commerce stores — this project is a ${project.type || 'project'}.`, 'widget_not_for_project');
	const form = widgets.signup;
	if (switchedOn('signup') || (body?.widgets?.signup && form.options.group !== current.widgets.signup.options.group)) await checkSignUp(project, form, switchedOn('signup'));
	const theme = body?.theme ? cleanTheme({ ...current.theme, ...body.theme }) : current.theme;
	await runInScope(scopeOf(project), () => SiteWidgets.updateOne({}, { $set: { widgets, theme } }, { upsert: true }));
	publicCache.delete(String(project._id));
	return loadWidgets(project);
};

/* ---------------------------------------------------- what mint.js gets */

/** What the website may know: all but the private ones. */
const shown = (list: { key: string; private?: boolean }[], values: any) => Object.fromEntries(list.filter(o => !o.private).map(o => [o.key, values[o.key]]));

const publicCache = new Map<string, { at: number; value: any }>();
const PUBLIC_TTL_MS = 30 * 1000;

/** After the shop changes: the next mint.js asks again. */
export const forgetPublicWidgets = (project: any) => publicCache.delete(String(project._id));

/**
 * The switched-on widgets and the look, for the site (no secrets — there are
 * none here). An empty primary colour takes the website's own (Site setup).
 */
export const publicWidgets = async (project: any) => {
	const key = String(project._id);
	const hit = publicCache.get(key);
	if (hit && Date.now() - hit.at < PUBLIC_TTL_MS) return hit.value;
	const { widgets, theme } = await loadWidgets(project);
	let primary = theme.primaryColor;
	if (!primary && project.type === 'website') {
		const site: any = await loadSite(project, { cached: true }).catch(() => null);
		const own = site?.identity?.primaryColor;
		if (HEX.test(own || '')) primary = own;
	}
	// The cart works only with the shop set up (a field since removed turns it off here).
	const shop = ['cart', 'checkout', 'thanks', 'orders'].some(n => widgets[n]?.enabled) ? await loadShop(project) : null;
	// The Sign-up form fills Marketing's contacts, so it's there while Marketing is on.
	const marketing = widgets.signup?.enabled ? (await runInScope(scopeOf(project), () => settingsOf()))?.status === 'on' : false;
	const needs = (name: string) =>
		name === 'signup' ? marketing : name === 'cart' ? !!shop : ['checkout', 'thanks', 'orders'].includes(name) ? !!shop?.order : WIDGET_TYPES[name]?.only ? project.type === WIDGET_TYPES[name].only : true;
	const value = {
		theme: { ...theme, primaryColor: primary || '#111827' },
		widgets: Object.fromEntries(
			Object.entries<any>(widgets)
				.filter(([name, w]) => w.enabled && needs(name))
				.map(([name, w]) => [name, { options: shown(WIDGET_TYPES[name].options, w.options), texts: shown(WIDGET_TYPES[name].texts, w.texts) }])
		),
		...(shop && { shop: { currency: shop.currency } }),
	};
	// A role login (W-27) names its role and knows whether it has a sign-up.
	if (value.widgets.login) {
		const info = await signInRoles(project).catch(() => null);
		if (info?.roles.length) (value as any).customerRoles = info.roles.map((r: any) => ({ value: r.value, label: r.label, signUp: !!r.signUp }));
	}
	publicCache.set(key, { at: Date.now(), value });
	return value;
};
