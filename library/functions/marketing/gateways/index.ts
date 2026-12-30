import type { SmsGateway } from './types.js';
import { bulksmsbd } from './bulksmsbd.js';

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
	coming({
		id: 'twilio',
		name: 'Twilio',
		countries: ['*'],
		summary: 'Sends to almost every country, with delivery reports and replies.',
		needs: 'In the US, your business registers with the phone networks first. That takes days to a week or more.',
		price: { from: 0.0083, to: 0.0832, currency: 'USD', note: 'US $0.0083 plus the network’s fee, UK $0.056, India $0.0832' },
		site: 'https://www.twilio.com',
	}),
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
export const gatewaysFor = (country: string) => [...GATEWAYS.filter(g => g.countries.includes(country)), ...(country === 'BD' ? [] : GATEWAYS.filter(g => g.countries.includes('*')))];
