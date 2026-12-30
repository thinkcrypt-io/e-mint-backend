import express, { Application } from 'express';
import dotenv from 'dotenv';
import connectDb from './db.js';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import requestIp from 'request-ip';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yamljs';

//import routes

import adminRouter from './routes-admin/admin.router.js';
import { syncDynamicModels } from './library/functions/dynamicModels.function.js';
import { ensureTenantIndexes } from './library/functions/tenantIndexes.function.js';
import { seedStarterTemplates } from './library/functions/templateSeed.function.js';
import { seedCountries } from './library/functions/countries.function.js';
import { seedHadesCountries } from './library/functions/hadesCountries.function.js';
import { schedulePreviewPurge } from './library/functions/templateSandbox.function.js';
import { scheduleTrashPurge } from './routes-admin/file/media.admin.route.js';
import { scheduleContentTick } from './library/functions/contentSchedule.function.js';
import { scheduleCourierSync } from './library/functions/commerce/courierSync.js';
import { scheduleSearchIndex } from './library/functions/commerce/search/indexer.js';
import { scheduleAutomationDue } from './library/functions/automationDue.function.js';
import { scheduleMarketing } from './library/functions/marketing/engine.js';
import { scheduleSeoWatch } from './library/functions/seoWatch.function.js';
import { scheduleSocialSweep } from './library/functions/chatbot/socialConnect.js';
import userRouter from './user-routes/user.router.js';
import appRouter from './app-route/app.router.js';
import sellerApi from './seller-api/sellerApi.js';
import staffApi from './staff/router.js';
import mcpRouter from './library/controllers/mcp/mcp.router.js';
import tenantRouter from './routes-tenant/tenant.router.js';
import tenantMcpRouter from './routes-tenant/mcp.router.js';
import commerceMcpRouter from './routes-tenant/commerceMcp.router.js';
import templatesMcpRouter from './library/controllers/templates/mcp.router.js';
import publicRouter from './routes-public/index.js';
import publicUploadsRouter from './routes-public/uploads.js';
import { attachChatbotSocket } from './library/functions/chatbot/socket.js';

//User Routes

const app: Application = express();

dotenv.config();
app.use(helmet());

// Load Swagger documentation
const swaggerDocument = YAML.load('./docs/swagger.yaml');

app.use(
	express.json({
		limit: '50mb',
		// Payment providers, couriers and Meta sign the exact bytes they send (docs/widgets W-06, docs/couriers CR-06, docs/chatbot).
		verify: (req: any, _res, buf) => {
			if (/^\/public\/((payments|couriers|whatsapp)\/|meta(\/|\?|$))/.test(String(req.url || ''))) req.rawBody = Buffer.from(buf);
		},
	})
);

const allowedOrigins = ['http://localhost:3000', 'http://example.com', 'http://localhost:3001'];

app.use(cors());
// Before the request logger: a connector's URL can carry its API key (/mcp/emk_…).
app.use('/mcp', mcpRouter);
// A tenant project's MCP (docs/multi-tenancy WO-10) — also before the logger, for keys in the URL.
app.use('/tenant/mcp', tenantMcpRouter);
// A commerce panel store login's MCP (docs/commerce-panel CP-07): its store's records only.
app.use('/tenant/commerce-mcp', commerceMcpRouter);
// Panel users' own AI (docs/panel-users PU-05): the same endpoint, named for the panel app.
app.use('/tenant/panel-mcp', commerceMcpRouter);
// Template Studio's MCP (docs/templates T-06) — its own emt_ keys; blueprints only.
app.use('/templates/mcp', templatesMcpRouter);
app.use(morgan('combined'));
app.use(requestIp.mw());

// Old databases' global unique indexes would refuse a project's `Client` (tenantIndexes.function.ts).
connectDb().then(() => {
	ensureTenantIndexes().catch(e => console.error(`Tenancy indexes: ${e.message}`));
	// The code starters as the first templates (docs/templates TD14), where missing.
	seedStarterTemplates();
	// The built-in countries (docs/widgets W-02), where missing.
	seedCountries();
	// Every country for Hades's sign-up (docs/hades-panel HD-30), where missing.
	seedHadesCountries();
	// Template previews older than 24 hours go, now and every hour (docs/templates T-04).
	schedulePreviewPurge();
	// Scheduled publishes and take-offs, every minute (docs/cms CMS-11).
	scheduleContentTick();
	// Couriers' quiet parcels asked about, every 15 minutes (docs/couriers CR-11).
	scheduleCourierSync();
	// Stores' search documents built from what changed: queued every 5 s, swept every 2 min (docs/search SI5).
	scheduleSearchIndex();
	// Automations' “when a date is reached” runs, every minute (docs/ecommerce/DISCOUNTS.md DS6).
	scheduleAutomationDue();
	// Marketing's SMS campaigns sent, and contacts kept in step with their pages (docs/marketing/EMAIL_SMS.md E14).
	scheduleMarketing();
	// Mint SEO's live sites checked again once a day; a lost connection → attention (docs/seo-panel SP-09).
	scheduleSeoWatch();
	// Connected Facebook Pages' tokens checked with Meta once a day (docs/social-connect MB-05).
	scheduleSocialSweep();
});

// Swagger UI setup
app.use(
	'/api-docs',
	swaggerUi.serve,
	swaggerUi.setup(swaggerDocument, {
		customCss: '.swagger-ui .topbar { display: none }',
		customSiteTitle: 'E-Mint Admin API Documentation',
		swaggerOptions: {
			persistAuthorization: true,
			displayRequestDuration: true,
		},
	})
);

// Global error handler
process.on('unhandledRejection', (reason, promise) => {
	console.log('Unhandled Rejection at:', promise, 'reason:', reason);
	process.exit(1);
});

process.on('uncaughtException', err => {
	console.log(`Error: ${err.message}`);
	process.exit(1);
});

app.use('/', (req, res, next) => {
	next();
});

const logger = async (req: any, res: any, next: any) => {
	try {
		const destPath = req.path.split('/').filter((p: string) => p);
		req.destPath = destPath?.[0];
		next();
	} catch (e) {
		next();
	}
};

app.use('/admin/api', logger, adminRouter);
// The tenant platform (docs/multi-tenancy): tenant users, organizations, projects.
app.use('/tenant/api', logger, tenantRouter);
// A project's upload endpoints (docs/api-builder AB-14) — POSTs that match one, before the public API; the rest pass on.
app.use('/public/api', (_req, res, next) => {
	res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
	next();
}, publicUploadsRouter);
// Tenant projects' public APIs and the customer login widget (docs/multi-tenancy WO-11).
app.use('/public', publicRouter);
app.use('/user-api', userRouter);
app.use('/app-api/', appRouter);
app.use('/api', sellerApi);
app.use('/staff-api/', staffApi);

//app.use('/api/orders', orderRoute);

app.use((req, res, next) => {
	return res
		.status(404)
		.json({ error: 'Not Found', message: 'The requested resource could not be found' });
});

const port: string | number = process.env.PORT || 5000;

const server = app.listen(port, () => console.log(`Server running on Port: ${port}`));
// The chatbot's chat over socket.io, for answers past Heroku's 30-second request limit (docs/chatbot).
attachChatbotSocket(server, port);

scheduleTrashPurge();

// Compile the models built in the model builder now rather than on the first
// admin request, so code models that link to them can populate straight away.
syncDynamicModels({ app, force: true }).catch(e => console.error(`Model builder: ${e.message}`));
