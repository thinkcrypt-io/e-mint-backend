// The super admin's Connect AI page (docs/multi-tenancy WO-64): its sidebar link, under Settings. No permission of its
// own — keys are made with the builder's edit permission, so the link shows to who has it. Safe to run again.
// Usage: npm run build && node scripts/seedConnectAi.js
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import SidebarCategory from '../dist/library/models/sidebarcategories/model.js';
import SidebarItem from '../dist/library/models/sidebaritems/model.js';

dotenv.config();

const uri = process.env.MONGO_CONNECTION_URI || process.env.MONGO_URI;
if (!uri) throw new Error('Set MONGO_CONNECTION_URI');
await mongoose.connect(uri);

let category = await SidebarCategory.findOne({ name: 'Settings' });
if (!category) category = await SidebarCategory.create({ name: 'Settings', icon: 'settings-2', priority: 10, isActive: true });

await SidebarItem.findOneAndUpdate(
	{ href: 'connect-ai' },
	{
		name: 'Connect AI',
		href: 'connect-ai',
		icon: 'plug',
		priority: 5,
		tooltip: 'Keys for your own Claude or ChatGPT to work in this panel',
		category: category._id,
		isActive: true,
		permissionProtected: true,
		permission: 'edit-builder',
	},
	{ upsert: true, setDefaultsOnInsert: true }
);

console.log('Connect AI: sidebar link ready');
await mongoose.disconnect();
