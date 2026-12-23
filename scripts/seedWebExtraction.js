// The super admin's Web extraction page (docs/web-extraction WX-03): its permission and sidebar link, under Hades,
// after Document extraction. Safe to run again.
// Usage: npm run build && node scripts/seedWebExtraction.js
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Permission from '../dist/library/models/permissions/model.js';
import SidebarCategory from '../dist/library/models/sidebarcategories/model.js';
import SidebarItem from '../dist/library/models/sidebaritems/model.js';

dotenv.config();

const uri = process.env.MONGO_CONNECTION_URI || process.env.MONGO_URI;
if (!uri) throw new Error('Set MONGO_CONNECTION_URI');
await mongoose.connect(uri);

await Permission.findOneAndUpdate(
	{ key: 'web-extraction' },
	{
		key: 'web-extraction',
		name: 'Web extraction',
		description: 'Read and audit whole websites without AI, read them again and delete them',
		options: { create: true, view: true, edit: true, delete: true },
		isActive: true,
	},
	{ upsert: true, setDefaultsOnInsert: true }
);

let category = await SidebarCategory.findOne({ name: 'Hades' });
if (!category) {
	const top = await SidebarCategory.findOne({}, { priority: 1 }).sort({ priority: -1 }).lean();
	category = await SidebarCategory.create({ name: 'Hades', icon: 'bot', priority: (top?.priority || 0) + 1, isActive: true });
}
await SidebarItem.findOneAndUpdate(
	{ href: 'web-extraction' },
	{
		name: 'Web extraction',
		href: 'web-extraction',
		icon: 'globe',
		priority: 7,
		tooltip: 'Read and audit a whole website without AI',
		category: category._id,
		isActive: true,
		permissionProtected: true,
		permission: 'view-web-extraction',
	},
	{ upsert: true, setDefaultsOnInsert: true }
);

console.log('Web extraction: permission and sidebar ready');
await mongoose.disconnect();
