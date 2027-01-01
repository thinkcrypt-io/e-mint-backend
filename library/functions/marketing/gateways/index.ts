import type { SmsGateway } from './types.js';
import { bulksmsbd } from './bulksmsbd.js';
import { twilio } from './twilio.js';

/**
 * The SMS gateways, in the order they're planned (docs/marketing EMAIL_SMS.md §8). The country comes first in set-up:
 * it lists only those that work there. The ones not built yet show as "Coming" and can't be connected.
 */

const coming = (g: Pick<SmsGateway, 'id' | 'name' | 'countries' | 'summary' | 'needs' | 'price'> & { site: string }): SmsGateway => ({
	...g,
	ready: false,
	links: { signUp: g.site },
	fields: [],
	batch: 0,
});

export const GATEWAYS: SmsGateway[] = [
	bulksmsbd,
	twilio,
	coming({
		id: 'telnyx',
		name: 'Telnyx',
		countries: ['US', 'CA'],
		summary: 'For sending a lot in the US and Canada.',
		needs: 'The same registration as Twilio.',
		price: { from: 0.004, to: 0.004, currency: 'USD', note: 'US $0.004 plus the network’s fee' },
		site: 'https://telnyx.com',
	}),
	coming({
		id: 'msg91',
		name: 'MSG91',
		countries: ['IN'],
		summary: 'For businesses inside India.',
		needs: 'India’s own registration (DLT), and every message approved first.',
		price: { from: 0, to: 0, currency: 'INR', note: 'See its site' },
		site: 'https://msg91.com',
	}),
];

export const gatewayOf = (id?: string) => GATEWAYS.find(g => g.id === id) || null;

/** The gateways for a country: its own first, then the ones that work everywhere. */
export const gatewaysFor = (country: string) => [...GATEWAYS.filter(g => g.countries.includes(country)), ...GATEWAYS.filter(g => g.countries.includes('*'))];

/** Works in most countries, rather than being made for one. */
export const isInternational = (g: SmsGateway) => g.countries.includes('*');
