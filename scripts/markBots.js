import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { botFromNetwork } from '../dist/library/functions/botDetect.function.js';

dotenv.config();

/**
 * docs/multi-tenancy WO-61: website analytics tells bots apart from people. New visits are marked as they come in;
 * this marks the ones recorded before — those from cloud networks (AWS, Google Cloud, Azure, Meta, DigitalOcean…),
 * the crawlers that pretend to be Chrome. Bots by name were never stored before WO-61 (track dropped them), and the
 * browser name itself wasn't kept, so the network is the only signal for old visits. Every project at once; events
 * and visitors both. Needs `npm run build` first.
 *
 * Run with:  node scripts/markBots.js           (dry run: what would be marked)
 *            node scripts/markBots.js --apply
 */

const apply = process.argv.includes('--apply');

const run = async () => {
	await mongoose.connect(process.env.MONGO_CONNECTION_URI);
	const db = mongoose.connection.db;
	const events = db.collection('websiteevents');
	const visitors = db.collection('websitevisitors');

	const networks = await events
		.aggregate([
			{ $match: { 'bot.kind': { $exists: false }, $or: [{ asn: { $type: 'number' } }, { org: { $type: 'string' } }] } },
			{ $group: { _id: { asn: '$asn', org: '$org', isp: '$isp' }, n: { $sum: 1 } } },
		])
		.toArray();

	let marked = 0;
	for (const { _id: net, n } of networks.sort((a, b) => b.n - a.n)) {
		const bot = botFromNetwork(net);
		if (!bot) continue;
		marked += n;
		console.log(`${String(n).padStart(6)}  ${bot.name.padEnd(22)} AS${net.asn ?? '?'} ${net.org || net.isp || ''}`);
		if (!apply) continue;
		const match = { 'bot.kind': { $exists: false }, asn: net.asn ?? null, org: net.org ?? null, isp: net.isp ?? null };
		await events.updateMany(match, { $set: { bot: { name: bot.name, kind: 'cloud', by: 'network' } } });
		await visitors.updateMany(
			{ 'bot.kind': { $exists: false }, 'place.asn': net.asn ?? null, 'place.org': net.org ?? null },
			{ $set: { bot: { name: bot.name, kind: 'cloud' } } }
		);
	}
	console.log(`\n${marked} events ${apply ? 'marked' : 'would be marked'} as bots.${apply ? '' : ' Run again with --apply.'}`);
	await mongoose.disconnect();
};

run().catch(e => {
	console.error(e);
	process.exit(1);
});
