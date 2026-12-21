// The super admin's Document extraction page (docs/doc-extraction DX-08): its permission and sidebar link, under
// Hades (it reads the files Hades learns from). Safe to run again.
// Usage: npm run build && node scripts/seedDocExtraction.js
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
	{ key: 'doc-extraction' },
	{
		key: 'doc-extraction',
		label: 'Document extraction',
		description: 'Read PDF, Word, Excel, CSV, JSON, text and image files without AI, re-run and delete runs',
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
	{ href: 'doc-extraction' },
	{
		name: 'Document extraction',
		href: 'doc-extraction',
		icon: 'file-search',
		priority: 6,
		tooltip: 'Read files without AI: text, tables and chunks',
		category: category._id,
		isActive: true,
		permissionProtected: true,
		permission: 'view-doc-extraction',
	},
	{ upsert: true, setDefaultsOnInsert: true }
);

console.log('Document extraction: permission and sidebar ready');
await mongoose.disconnect();
