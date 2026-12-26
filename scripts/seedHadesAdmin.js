// The super admin's Hades pages (docs/hades-panel HD-30, HD-31, pricing): their permissions and sidebar links. Safe to run again.
// Usage: npm run build && node scripts/seedHadesAdmin.js
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Permission from '../dist/library/models/permissions/model.js';
import SidebarCategory from '../dist/library/models/sidebarcategories/model.js';
import SidebarItem from '../dist/library/models/sidebaritems/model.js';

dotenv.config();

const uri = process.env.MONGO_CONNECTION_URI || process.env.MONGO_URI;
if (!uri) throw new Error('Set MONGO_CONNECTION_URI');
await mongoose.connect(uri);

const permissions = [
	{ key: 'hades-countries', label: 'Hades countries', description: 'The countries Hades’s sign-up offers, with flags and phone extensions', options: { create: false, view: true, edit: true, delete: false } },
	{ key: 'hades-ai', label: 'Hades AI', description: 'Which AI Hades AI answers with, and its key and model', options: { create: false, view: true, edit: true, delete: false } },
	{ key: 'hades-plans', label: 'Hades plans & fees', description: 'Hades plans (the basic fee), credit packs and how long credits last', options: { create: false, view: true, edit: true, delete: false } },
	{ key: 'hades-token-pricing', label: 'Hades token pricing', description: 'VAT, overhead, markup, the credit’s price and each model’s token prices', options: { create: false, view: true, edit: true, delete: false } },
	{ key: 'hades-payments', label: 'Hades payments', description: 'The gateway customers pay with (Polar or Paddle), sandbox or live, its keys, and the last payments', options: { create: false, view: true, edit: true, delete: false } },
	{ key: 'hades-signups', label: 'Hades sign-ups', description: 'Everyone who has a Hades', options: { create: false, view: true, edit: true, delete: false } },
];
for (const p of permissions) await Permission.findOneAndUpdate({ key: p.key }, { ...p, isActive: true }, { upsert: true, setDefaultsOnInsert: true });

let category = await SidebarCategory.findOne({ name: 'Hades' });
if (!category) {
	const top = await SidebarCategory.findOne({}, { priority: 1 }).sort({ priority: -1 }).lean();
	category = await SidebarCategory.create({ name: 'Hades', icon: 'bot', priority: (top?.priority || 0) + 1, isActive: true });
}
const items = [
	{ name: 'Sign-ups', href: 'hades-signups', icon: 'users', priority: 1, tooltip: 'Everyone who has a Hades' },
	{ name: 'Countries', href: 'hades-countries', icon: 'globe', priority: 2, tooltip: 'Countries, flags and phone extensions' },
	{ name: 'Hades AI', href: 'hades-ai', icon: 'sparkles', priority: 3, tooltip: 'Which AI Hades AI uses, with its key and model' },
	{ name: 'Plans & fees', href: 'hades-plans', icon: 'badge-dollar-sign', priority: 4, tooltip: 'Plans, credit packs and credit expiry' },
	{ name: 'Token pricing', href: 'hades-token-pricing', icon: 'coins', priority: 5, tooltip: 'How replies turn into credits' },
	{ name: 'Payments', href: 'hades-payments', icon: 'credit-card', priority: 6, tooltip: 'Polar or Paddle, sandbox or live, and their keys' },
];
for (const item of items)
	await SidebarItem.findOneAndUpdate(
		{ href: item.href },
		{ ...item, category: category._id, isActive: true, permissionProtected: true, permission: `view-${item.href}` },
		{ upsert: true, setDefaultsOnInsert: true }
	);

console.log('Hades admin: permissions and sidebar ready');
await mongoose.disconnect();
