import mongoose, { Schema } from 'mongoose';
import { tenantScoped } from '../../functions/tenantScope.function.js';

/**
 * A key an AI client (Claude, ChatGPT, Cursor…) connects to the MCP endpoint
 * with. Only a sha256 of the secret is stored — the secret is shown once when
 * the key is made. A key acts as the admin who made it, and never with more
 * than that admin's role allows; `scopes` narrow it further. `manage` — change
 * the platform's organizations, projects, waitlist… — is the super admin's only.
 */
const schema = new Schema<any>(
	{
		name: { type: String, required: true, trim: true, maxlength: 80 },
		// The first characters of the secret, shown so a key can be recognised.
		prefix: { type: String, required: true },
		hash: { type: String, required: true, unique: true, select: false },
		scopes: { type: [String], enum: ['read', 'build', 'data', 'publish', 'manage'], default: ['read', 'build'] },
		createdBy: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
		// A commerce panel store login's own key (docs/commerce-panel CP-07): /tenant/commerce-mcp only, its store's records.
		panelAdmin: { type: Schema.Types.ObjectId, ref: 'PanelAdmin', index: true },
		lastUsedAt: { type: Date },
		expiresAt: { type: Date },
		revokedAt: { type: Date },
	},
	{ timestamps: true, versionKey: false }
);

// Tenant documents carry organization/project; every query is confined to its scope (docs/multi-tenancy).
schema.plugin(tenantScoped);

export default mongoose.model<any>('ApiKey', schema, 'apikeys');
