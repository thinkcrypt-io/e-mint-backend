/** robots.txt (RFC 9309): the group for us or for everyone, the longest matching rule wins, allow wins a tie. */
type Rule = { allow: boolean; path: string; re: RegExp };
export type Robots = { rules: Rule[]; delay: number; sitemaps: string[] };

const toRe = (path: string) => {
	const end = path.endsWith('$');
	const body = (end ? path.slice(0, -1) : path).replace(/\*{2,}/g, '*').split('*').map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
	return new RegExp(`^${body.join('.*?')}${end ? '$' : ''}`);
};

export const parseRobots = (text: string, agent = 'mintwebreader'): Robots => {
	const groups: { agents: string[]; rules: Rule[]; delay: number }[] = [];
	const sitemaps: string[] = [];
	let cur: (typeof groups)[number] | null = null;
	let open = false; // still listing user-agents of one group
	for (const raw of text.slice(0, 500_000).split(/\r\n|\r|\n/)) {
		const line = raw.replace(/#.*$/, '').trim();
		const at = line.indexOf(':');
		if (at < 1) continue;
		const key = line.slice(0, at).trim().toLowerCase();
		const value = line.slice(at + 1).trim();
		if (key === 'sitemap') {
			if (value) sitemaps.push(value);
		} else if (key === 'user-agent') {
			if (!cur || !open) groups.push((cur = { agents: [], rules: [], delay: 0 }));
			cur.agents.push(value.toLowerCase());
			open = true;
		} else if (cur) {
			open = false;
			// More than a few wildcards only slows matching down; real files don't have them.
			if ((key === 'disallow' || key === 'allow') && value && value.length < 500 && value.split('*').length < 12) cur.rules.push({ allow: key === 'allow', path: value, re: toRe(value) });
			else if (key === 'crawl-delay') cur.delay = Math.max(0, Number(value) || 0);
		}
	}
	const mine = groups.filter(g => g.agents.some(a => a !== '*' && a && agent.includes(a)));
	const use = mine.length ? mine : groups.filter(g => g.agents.includes('*'));
	return { rules: use.flatMap(g => g.rules), delay: Math.max(0, ...use.map(g => g.delay)), sitemaps };
};

export const allowed = (robots: Robots, url: string) => {
	const u = new URL(url);
	const path = u.pathname + u.search;
	let best: Rule | null = null;
	for (const r of robots.rules) if (r.re.test(path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
	return !best || best.allow;
};
