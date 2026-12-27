import DocExtraction from '../../models/tenancy/docExtraction.model.js';
import WebExtraction from '../../models/tenancy/webExtraction.model.js';
import { projectHooks } from '../projectHooks.function.js';
import { deleteSite } from '../webExtract/crawl.js';
import { deleteJob } from './jobs.js';
import { deleteKnowledge } from './knowledge.js';

/** A deleted project's files, websites and what was written from them go with it (docs/hades-panel HD-35). */
projectHooks.onRemoved(async (projectId: any) => {
	const mine = { scope: 'project', project: projectId };
	for (const { _id } of await DocExtraction.find(mine, { _id: 1 }).lean<any[]>()) {
		await deleteJob(_id);
		await deleteKnowledge(_id);
	}
	for (const { _id } of await WebExtraction.find(mine, { _id: 1 }).lean<any[]>()) await deleteSite(_id);
});
