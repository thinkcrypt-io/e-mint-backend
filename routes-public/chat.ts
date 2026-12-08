/**
 * The website chat bubble (docs/chatbot CB-08, D11), served at GET /public/chat.js:
 *
 *   <script src="https://<api>/public/chat.js" data-key="<project key>" defer></script>
 *
 * Draws a chat button and panel in a Shadow DOM (the site's CSS can't reach it) and talks to the project's chatbot
 * over socket.io's `/chat` namespace (library/functions/chatbot/socket.ts) — so a slow AI is never cut off at 30 s
 * and the team's replies arrive at once. It speaks socket.io's wire format over a plain WebSocket, no client
 * library. When a WebSocket can't open (some office networks) it falls back to POST /chatbot/chat.
 *
 * Attributes:
 *   data-key      the project key (mint_pk_…) — required
 *   data-api      the public API, default <script's origin>/public/api   (mint-chat: /_mint-chat/api)
 *   data-socket   socket.io's path, default <script's origin>/socket.io/ (mint-chat: /_mint-chat/socket.io/)
 *   data-open     open the chat at once (a "Chat" page)
 *
 * Look: Hades' staff card (paper, ink, ember accent, mono caps, square corners). The bubble colour is the accent; left
 * at the default black it is ember. Voice: a mic button where the browser has speech recognition (see "Talk instead").
 *
 * The page can drive it: window.MintChat.open() / .close() / .toggle().
 * The visitor's id is kept in localStorage (mintChatId); it is what the server knows the thread by.
 *
 * No backticks and no "${" below: the script is a String.raw template.
 */
export const CHAT_JS = String.raw`(function () {
	'use strict';
	if (window.__mintChat) return;
	var script = document.currentScript || document.querySelector('script[data-key][src*="chat.js"]');
	if (!script) return;
	var KEY = script.getAttribute('data-key') || '';
	if (!/^mint_pk_/.test(KEY)) return console.warn('Mint chat: data-key needs the project key (mint_pk_…)');
	window.__mintChat = true;

	var here = new URL(script.src, location.href);
	var API = new URL(script.getAttribute('data-api') || here.origin + '/public/api', location.href).href.replace(/\/+$/, '');
	var SOCKET = new URL(script.getAttribute('data-socket') || here.origin + '/socket.io/', location.href).href;

	var store = {
		get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
		set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
	};
	var visitor = store.get('mintChatId');
	if (!visitor || !/^[A-Za-z0-9_:-]{6,120}$/.test(visitor)) {
		visitor = 'v_' + (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
		store.set('mintChatId', visitor);
	}

	/* ------------------------------------------------------------ talking to Mint */

	var http = function (method, path, body) {
		return fetch(API + '/' + path + (path.indexOf('?') > -1 ? '&' : '?') + 'apiKey=' + encodeURIComponent(KEY), {
			method: method,
			headers: body ? { 'Content-Type': 'application/json' } : {},
			body: body ? JSON.stringify(body) : undefined,
		}).then(function (res) {
			return res.json().catch(function () { return {}; }).then(function (out) {
				if (!res.ok) return { ok: false, status: res.status, message: out.message || 'No answer — try again.', code: out.code };
				out.ok = true;
				return out;
			});
		}, function () { return { ok: false, status: 0, message: 'You seem to be offline.' }; });
	};

	/**
	 * socket.io (Engine.IO 4) over a WebSocket, namespace /chat: 0 open → "40/chat,{auth}" → "40/chat,{sid}";
	 * events "42/chat,<ack id>[name, data]", their answers "43/chat,<ack id>[data]"; the server pings "2", we say "3".
	 */
	var Sock = function (onEvent, onState) {
		var ws, ready = false, acks = {}, n = 0, queue = [], stopped = false, tries = 0, everOpen = false;
		var NS = '/chat,';
		var open = function () {
			var u = new URL(SOCKET);
			u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
			u.searchParams.set('EIO', '4');
			u.searchParams.set('transport', 'websocket');
			try { ws = new WebSocket(u.href); } catch (e) { return onState('failed'); }
			var opened = setTimeout(function () { if (!ready) ws.close(); }, 8000);
			ws.onmessage = function (e) {
				var d = String(e.data);
				if (d === '2') return ws.send('3');
				if (d.charAt(0) === '0') return ws.send('40' + NS + JSON.stringify({ key: KEY, visitor: visitor }));
				if (d.charAt(0) !== '4' || d.slice(2, 2 + NS.length) !== NS) return;
				var kind = d.charAt(1), rest = d.slice(2 + NS.length), m;
				if (kind === '0') {
					clearTimeout(opened);
					ready = true; everOpen = true; tries = 0;
					onState('open');
					var q = queue; queue = [];
					q.forEach(function (x) { x.go(); });
				} else if (kind === '4') {
					stopped = true;
					var why = {}; try { why = JSON.parse(rest); } catch (x) {}
					onState('refused', why.message);
					ws.close();
				} else if (kind === '2' && (m = rest.match(/^\d*(\[[\s\S]*\])$/))) {
					var ev = JSON.parse(m[1]);
					onEvent(ev[0], ev[1]);
				} else if (kind === '3' && (m = rest.match(/^(\d+)(\[[\s\S]*\])$/))) {
					var cb = acks[m[1]];
					delete acks[m[1]];
					if (cb) cb(JSON.parse(m[2])[0]);
				}
			};
			ws.onclose = function () {
				clearTimeout(opened);
				ready = false;
				var pending = acks; acks = {};
				Object.keys(pending).forEach(function (k) { pending[k]({ ok: false, status: 0, message: 'The connection dropped — try again.' }); });
				if (stopped) return;
				tries++;
				// Never opened twice in a row: this network won't carry a WebSocket.
				if (!everOpen && tries >= 2) {
					stopped = true;
					onState('failed');
					var q = queue; queue = [];
					return q.forEach(function (x) { x.cb({ ok: false, status: 0, retry: true }); });
				}
				onState('closed');
				setTimeout(open, Math.min(30000, 1000 * Math.pow(2, tries)));
			};
		};
		open();
		return {
			emit: function (name, data, cb) {
				var go = function () {
					var id = n++;
					acks[id] = cb;
					ws.send('42' + NS + id + JSON.stringify([name, data || {}]));
				};
				if (ready) go();
				else if (stopped) cb({ ok: false, status: 0, retry: true });
				else queue.push({ go: go, cb: cb });
			},
		};
	};

	/* ------------------------------------------------------------------ drawing */

	var ICON_CHAT = '<svg viewBox="0 0 100 100" width="40" height="40" aria-hidden="true"><path d="M14 18H86V66H46L28 84V66H14Z" fill="none" stroke="#f4f3ee" stroke-width="5" stroke-linejoin="miter"/><rect x="34" y="31" width="8" height="22" fill="#f4f3ee"/><rect x="58" y="31" width="8" height="22" fill="#f4f3ee"/><circle class="core acc" cx="50" cy="42" r="5.5"/><path class="spark acc" d="M86 4l2.4 6.6L95 13l-6.6 2.4L86 22l-2.4-6.6L77 13l6.6-2.4z"/></svg>';
	var ICON_MARK = '<svg viewBox="0 0 100 100" aria-hidden="true" style="display:block;width:100%;height:100%"><rect width="100" height="100" fill="#0d0d0c"/><rect x="22" y="19" width="14" height="62" fill="#f4f3ee"/><rect x="65" y="19" width="12" height="62" fill="#f4f3ee"/><circle cx="50" cy="49" r="10.5" fill="#ff4a1c"/></svg>';
	var SVG = function (d) { return '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
	// The launcher's pictures the owner can pick (anything else keeps Hades' own mark)
	var LAUNCH_ICONS = {
		bubble: SVG('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'),
		round: SVG('<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>'),
		dots: SVG('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 10h.01M12 10h.01M16 10h.01"/>'),
		sparkle: SVG('<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 17l.8 2.2L22 20l-2.2.8L19 23l-.8-2.2L16 20l2.2-.8z"/>'),
		headset: SVG('<path d="M3 14v-2a9 9 0 0 1 18 0v2"/><path d="M21 15a2 2 0 0 1-2 2h-1v-5h3zM3 15a2 2 0 0 0 2 2h1v-5H3z"/><path d="M18 17v1a3 3 0 0 1-3 3h-2"/>'),
		smile: SVG('<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>'),
		help: SVG('<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>')
	};
	var ICON_X = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
	var ICON_SEND = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>';
	var ICON_VOL = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>';
	var ICON_MUTE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4Z"/><path d="m22 9-6 6M16 9l6 6"/></svg>';
	var ICON_KB = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true"><rect x="2" y="6" width="20" height="12"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>';
	var ICON_MIC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/></svg>';

	/** Dark or light ink, whichever reads on the colour (the accent is ember by default, which takes dark ink). */
	var inkOn = function (hex) {
		var c = parseInt(hex.slice(1), 16), r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
		return 0.299 * r + 0.587 * g + 0.114 * b > 110 ? '#0d0d0c' : '#f4f3ee';
	};

	var CSS = function (look) {
		var side = look.position === 'left' ? 'left' : 'right';
		var acc = look.color;
		var accInk = inkOn(acc);
		// The owner's choices (Chatbot → Behaviour → Chat button): corner shape and typeface
		var R = { square: { r: 0, rb: 0, rm: 0 }, slight: { r: 8, rb: 6, rm: 6 }, rounded: { r: 18, rb: 12, rm: 14 }, pill: { r: 24, rb: 999, rm: 18 } }[look.radius] || { r: 0, rb: 0, rm: 0 };
		var F = { system: 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif', serif: 'Georgia,"Times New Roman",serif', rounded: 'ui-rounded,"SF Pro Rounded","Nunito","Quicksand",system-ui,sans-serif', mono: 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace' }[look.font] || '';
		return [
			':host{all:initial}',
			'*{box-sizing:border-box;font-family:var(--sans)}',
			'.wrap{--acc:' + acc + ';--ink:#0d0d0c;--paper:#f4f3ee;--card:#fcfcf8;--line:rgba(13,13,12,.14);--mute:rgba(13,13,12,.6);--sans:"Inter Tight",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;--mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;position:fixed;bottom:20px;' + side + ':20px;z-index:2147483000;display:flex;flex-direction:column;align-items:' + (side === 'left' ? 'flex-start' : 'flex-end') + ';gap:14px}',
			'.wrap{--r:' + R.r + 'px;--rb:' + R.rb + 'px;--rm:' + R.rm + 'px}',
			F ? '.wrap{--sans:' + F + ';--mono:' + F + '}' : '',
			'.acc{fill:var(--acc)}',
			'.orbit{transform-origin:50px 50px;animation:spin 6s linear infinite}',
			'.core{transform-origin:50px 42px;animation:breathe 2.4s ease-in-out infinite}',
			'.spark{transform-origin:86px 13px;animation:twinkle 3.2s ease-in-out infinite}',
			'@keyframes spin{to{transform:rotate(360deg)}}',
			'@keyframes breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.55)}}',
			'@keyframes twinkle{0%,100%{transform:scale(.4) rotate(0);opacity:.25}50%{transform:scale(1.1) rotate(45deg);opacity:1}}',
			'@keyframes pop{from{transform:scale(.4);opacity:0}to{transform:none;opacity:1}}',
			'@keyframes ping{0%{transform:scale(1);opacity:.8}70%,100%{transform:scale(1.5);opacity:0}}',
			'@keyframes rise{from{transform:translateY(8px);opacity:0}to{transform:none;opacity:1}}',
			'@keyframes eq{0%,100%{transform:scaleY(.25)}50%{transform:scaleY(1)}}',
			'.launch{animation:pop .45s cubic-bezier(.2,.9,.3,1.3) backwards;transition:transform .15s}',
			'.launch:hover{transform:translate(-2px,-2px);box-shadow:7px 7px 0 ' + acc + '}',
			'.launch::after{content:"";position:absolute;inset:-1px;border-radius:var(--rb);border:1px solid ' + acc + ';pointer-events:none;animation:ping 3.2s ease-out infinite}',
			'.wrap.open .launch::after{display:none}',
			'.ico{position:relative;width:40px;height:40px;flex:none}',
			'.i1,.i2{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;transition:transform .35s cubic-bezier(.2,.9,.3,1.2),opacity .2s}',
			'.i2{opacity:0;transform:rotate(-90deg) scale(.4)}',
			'.wrap.open .i1{opacity:0;transform:rotate(90deg) scale(.4)}',
			'.wrap.open .i2{opacity:1;transform:none}',
			'.wrap.open .lbl{display:none}',
			'.launch{display:flex;align-items:center;justify-content:center;gap:10px;border:1px solid var(--ink);cursor:pointer;background:var(--ink);color:var(--paper);height:56px;min-width:56px;padding:0 13px;border-radius:var(--rb);box-shadow:5px 5px 0 ' + acc + ';font:600 12px var(--mono);letter-spacing:.1em;text-transform:uppercase;position:relative}',
			'.launch:focus-visible,.send:focus-visible,.close:focus-visible,.mic:focus-visible{outline:3px solid ' + acc + ';outline-offset:3px}',
			'.dot{position:absolute;top:-6px;right:-6px;width:14px;height:14px;border-radius:50%;background:' + acc + ';border:2px solid var(--paper);display:none}',
			'.dot.on{display:block}',
			'.panel{position:absolute;bottom:72px;' + side + ':0;transform-origin:bottom ' + side + ';opacity:0;visibility:hidden;pointer-events:none;transform:translateY(18px) scale(.94);transition:opacity .22s ease,transform .32s cubic-bezier(.2,.9,.3,1.1),visibility 0s linear .32s;width:380px;max-width:calc(100vw - 24px);height:600px;max-height:calc(100vh - 110px);background:var(--card);color:var(--ink);border:1px solid var(--ink);border-radius:var(--r);box-shadow:8px 8px 0 var(--ink);display:flex;flex-direction:column;overflow:hidden}',
			'.panel.on{opacity:1;visibility:visible;pointer-events:auto;transform:none;transition-delay:0s}',
			'.top{display:flex;align-items:center;justify-content:space-between;height:42px;padding:0 6px 0 18px;background:var(--ink);color:var(--paper);font:500 11px var(--mono);letter-spacing:.16em;text-transform:uppercase;flex:none}',
			'.say{border:0;background:transparent;color:inherit;cursor:pointer;padding:8px;display:flex;border-radius:var(--rb);margin-left:auto}',
			'.say[hidden]{display:none}',
			'.say:focus-visible{outline:3px solid ' + acc + ';outline-offset:-3px}',
			'.close{border:0;background:transparent;color:inherit;cursor:pointer;padding:8px;display:flex;border-radius:var(--rb)}',
			'.id{display:flex;align-items:center;gap:16px;padding:16px 18px;border-bottom:1px solid var(--line);flex:none}',
			'.mk{width:56px;height:56px;flex:none;border:1px solid var(--line);padding:4px;background:var(--card)}',
			'.who-b{min-width:0}',
			'.who-b b{display:block;font-size:30px;line-height:1;letter-spacing:-.04em;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
			'.sub{margin-top:7px;font:500 11px var(--mono);letter-spacing:.16em;text-transform:uppercase;color:var(--mute)}',
			'.state{margin-top:6px;display:flex;align-items:center;gap:7px;font:500 12px var(--mono);letter-spacing:.14em;text-transform:uppercase}',
			'.led{width:9px;height:9px;border-radius:50%;background:' + acc + ';flex:none}',
			'.list{flex:1;overflow-y:auto;padding:16px 18px;display:flex;flex-direction:column;gap:10px;background:var(--paper)}',
			'.msg{animation:rise .28s ease both;max-width:86%;padding:10px 12px;border-radius:var(--rm);font-size:14px;line-height:1.45;white-space:pre-wrap;word-wrap:break-word}',
			'.msg a{color:inherit;text-decoration:underline}',
			'.user{align-self:flex-end;background:var(--ink);color:var(--paper)}',
			'.assistant,.staff{align-self:flex-start;background:#fff;border:1px solid rgba(13,13,12,.22);border-left:3px solid ' + acc + '}',
			'.who{display:block;font:500 10px var(--mono);letter-spacing:.16em;text-transform:uppercase;color:var(--mute);margin-bottom:4px}',
			'.note{align-self:center;font:500 11px var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--mute);text-align:center;padding:2px 8px}',
			'.typing{align-self:flex-start;display:none;gap:5px;padding:13px 14px;background:#fff;border:1px solid rgba(13,13,12,.22);border-left:3px solid ' + acc + '}',
			'.typing.on{display:flex}',
			'.typing i{width:6px;height:6px;background:var(--ink);animation:b 1.2s infinite}',
			'.typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}',
			'@keyframes b{0%,60%,100%{opacity:.25}30%{opacity:1}}',
			'@keyframes ring{0%{box-shadow:0 0 0 0 ' + acc + '}100%{box-shadow:0 0 0 10px transparent}}',
			'@media (prefers-reduced-motion:reduce){*,*::after{animation:none!important;transition-duration:.01ms!important}}',
			'.vc{padding:10px;border-top:1px solid var(--ink);background:var(--card);flex:none;display:flex;flex-direction:column;gap:8px}',
			'.vc[hidden],form[hidden]{display:none}',
			'.cap{min-height:36px;max-height:72px;overflow-y:auto;font-size:14px;line-height:1.4;color:var(--ink);padding:2px 4px}',
			'.cap:empty::before{content:attr(data-idle);color:rgba(13,13,12,.45)}',
			'.vrow{display:flex;gap:8px}',
			'.kb{border:1px solid var(--ink);background:#fff;color:var(--ink);width:44px;height:48px;flex:none;cursor:pointer;display:flex;align-items:center;justify-content:center;border-radius:var(--rb)}',
			'.kb:hover{background:var(--paper)}',
			'.talk{flex:1;height:48px;display:flex;align-items:center;justify-content:center;gap:10px;border:1px solid var(--ink);background:var(--ink);color:var(--paper);cursor:pointer;border-radius:var(--rb);font:600 12px var(--mono);letter-spacing:.14em;text-transform:uppercase}',
			'.talk:disabled{opacity:.4;cursor:default}',
			'.talk .bars{display:none;align-items:center;gap:3px;height:18px}',
			'.talk .bars i{width:3px;height:100%;background:currentColor;transform-origin:center;animation:eq .9s ease-in-out infinite}',
			'.talk .bars i:nth-child(2){animation-delay:.15s}.talk .bars i:nth-child(3){animation-delay:.3s}.talk .bars i:nth-child(4){animation-delay:.45s}',
			'.talk.listen{background:' + acc + ';border-color:' + acc + ';color:' + accInk + ';animation:ring 1.3s infinite}',
			'.talk.listen .bars{display:flex}.talk.listen .mi{display:none}',
			'.talk.lv .bars i{animation:none;transform:scaleY(max(.2,calc(var(--lv,.2)*.8)))}.talk.lv .bars i:nth-child(2){transform:scaleY(max(.2,var(--lv,.2)))}.talk.lv .bars i:nth-child(3){transform:scaleY(max(.2,calc(var(--lv,.2)*.9)))}.talk.lv .bars i:nth-child(4){transform:scaleY(max(.2,calc(var(--lv,.2)*.7)))}',
			'.talk.speak{background:#fff;color:var(--ink)}',
			'.talk:focus-visible,.kb:focus-visible{outline:3px solid ' + acc + ';outline-offset:3px}',
			'form{display:flex;gap:8px;padding:10px;border-top:1px solid var(--ink);background:var(--card);flex:none}',
			'textarea{flex:1;min-width:0;resize:none;border:1px solid var(--ink);border-radius:var(--rb);padding:10px 12px;font-size:14px;line-height:1.4;max-height:120px;color:var(--ink);background:#fff}',
			'textarea::placeholder{color:rgba(13,13,12,.45)}',
			'textarea:focus{outline:none;box-shadow:0 0 0 1px ' + acc + ';border-color:' + acc + '}',
			'.send,.mic{border:1px solid var(--ink);border-radius:var(--rb);width:44px;flex:none;cursor:pointer;display:flex;align-items:center;justify-content:center}',
			'.send{background:var(--ink);color:var(--paper)}',
			'.send:not(:disabled):hover{background:' + acc + ';border-color:' + acc + ';color:' + accInk + '}',
			'.send:disabled{opacity:.35;cursor:default}',
			'.mic{background:#fff;color:var(--ink)}',
			'.mic:hover{background:var(--paper)}',
			'.mic.on{background:' + acc + ';border-color:' + acc + ';color:' + accInk + ';animation:ring 1.3s infinite}',
			'.mic:disabled{opacity:.35;cursor:default}',
			'.mic[hidden]{display:none}',
			'@media (max-width:480px){.wrap.open{inset:0;gap:0}.wrap.open .launch{display:none}.wrap.open .panel{position:fixed;inset:0;bottom:0;width:100vw;max-width:none;height:100%;max-height:none;border:0;box-shadow:none;transform:translateY(24px)}.wrap.open .panel.on{transform:none}}',
			look.radius && look.radius !== 'square' ? '.panel{box-shadow:0 14px 40px rgba(0,0,0,.22)}.launch,.launch:hover{box-shadow:0 6px 20px rgba(0,0,0,.28)}' : ''
		].join('');
	};

	/** Text with its web addresses as links — built from text nodes, never HTML. */
	var fill = function (el, text) {
		var re = /https?:\/\/[^\s<>"')\]]+/g, last = 0, m;
		while ((m = re.exec(text))) {
			if (m.index > last) el.appendChild(document.createTextNode(text.slice(last, m.index)));
			var a = document.createElement('a');
			a.href = m[0];
			a.target = '_blank';
			a.rel = 'noopener noreferrer';
			a.textContent = m[0];
			el.appendChild(a);
			last = m.index + m[0].length;
		}
		if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
	};

	var start = function (about) {
		var look = about.look || {};
		if (!about.on || look.show === false) return;
		// The colour is the accent. Left at the default black it becomes Hades' ember, so the chat isn't black on black.
		look.color = /^#[0-9a-fA-F]{6}$/.test(look.color || '') && look.color.toLowerCase() !== '#111111' ? look.color : '#ff4a1c';
		var name = about.name || 'Hades';

		var host = document.createElement('div');
		host.setAttribute('data-mint-chat', '');
		var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
		root.innerHTML =
			'<style>' + CSS(look) + '</style>' +
			'<div class="wrap">' +
			'<section class="panel" role="dialog" aria-label="Chat"><div class="top"><span>Staff card</span><button class="say" type="button" aria-label="Hades speaks its replies when you talk: on" aria-pressed="true" hidden>' + ICON_VOL + '</button><button class="close" type="button" aria-label="Close the chat">' + ICON_X + '</button></div>' +
			'<div class="id"><div class="mk">' + ICON_MARK + '</div><div class="who-b"><b></b><div class="sub">AI employee</div><div class="state"><i class="led"></i><span class="st">On shift</span></div></div></div>' +
			'<div class="list" role="log" aria-live="polite"><div class="typing" aria-label="Typing"><i></i><i></i><i></i></div></div>' +
			'<form><textarea rows="1" maxlength="1000" aria-label="Your message" placeholder="Write a message…"></textarea><button class="mic" type="button" aria-label="Talk instead of typing" aria-pressed="false" hidden>' + ICON_MIC + '</button><button class="send" type="submit" aria-label="Send" disabled>' + ICON_SEND + '</button></form>' +
			'<div class="vc" hidden><div class="cap" data-idle="Tap to talk. I’ll write down what you say." aria-live="polite"></div><div class="vrow"><button class="kb" type="button" aria-label="Switch to typing">' + ICON_KB + '</button><button class="talk" type="button"><span class="mi">' + ICON_MIC + '</span><span class="bars"><i></i><i></i><i></i><i></i></span><span class="tl">Tap to talk</span></button></div></div></section>' +
			'<button class="launch" type="button" aria-label="Open the chat" aria-expanded="false"><span class="ico"><span class="i1">' + ICON_CHAT + '</span><span class="i2">' + ICON_X + '</span></span><span class="lbl"></span><span class="dot"></span></button>' +
			'</div>';
		document.body.appendChild(host);

		var $ = function (s) { return root.querySelector(s); };
		var wrap = $('.wrap'), panel = $('.panel'), list = $('.list'), typing = $('.typing'), input = $('textarea'), send = $('.send'), launch = $('.launch'), dot = $('.dot'), state = $('.st'), mic = $('.mic'), say = $('.say'), vc = $('.vc'), cap = $('.cap'), talk = $('.talk'), kb = $('.kb'), tl = $('.tl'), form = $('form');
		$('.who-b b').textContent = name;
		if (LAUNCH_ICONS[look.icon]) $('.i1').innerHTML = LAUNCH_ICONS[look.icon];
		if (look.label) $('.lbl').textContent = look.label;
		else $('.lbl').remove();

		var isOpen = false, loaded = false, busy = false, sock = null, viaHttp = !('WebSocket' in window);

		var add = function (m, note) {
			var el = document.createElement('div');
			if (note) { el.className = 'note'; el.textContent = m; }
			else {
				el.className = 'msg ' + (m.role === 'user' ? 'user' : m.role === 'staff' ? 'staff' : 'assistant');
				if (m.role === 'staff') {
					var who = document.createElement('span');
					who.className = 'who';
					who.textContent = 'Team';
					el.appendChild(who);
				}
				fill(el, String(m.text || ''));
			}
			list.insertBefore(el, typing);
			list.scrollTop = list.scrollHeight;
			return el;
		};
		var showTyping = function (on) {
			typing.classList.toggle('on', on);
			list.scrollTop = list.scrollHeight;
		};

		var thread = function (out) {
			if (loaded) return;
			if (out.conversation) store.set('mintChatThread', '1');
			var msgs = out.messages || [];
			if (!msgs.length && about.greeting) add({ role: 'assistant', text: about.greeting });
			msgs.forEach(function (m) { add(m); });
			loaded = true;
		};

		var onEvent = function (name, data) {
			if (name !== 'chat:message' || !data || !data.text) return;
			add(data);
			if (!isOpen) dot.classList.add('on');
		};
		var onState = function (s, why) {
			state.textContent = s === 'closed' ? 'Reconnecting…' : 'On shift';
			if (s === 'failed') { viaHttp = true; sock = null; if (isOpen && !loaded) hello(); }
			if (s === 'refused') { viaHttp = true; sock = null; if (why) console.warn('Mint chat:', why); }
		};
		var connect = function () {
			if (!sock && !viaHttp) sock = Sock(onEvent, onState);
		};

		// One hello at a time: a returning visitor's page asks at load, and opening the chat before the answer
		// comes would otherwise ask again and draw the thread twice.
		var asking = false;
		var hello = function () {
			if (loaded || asking) return;
			asking = true;
			if (viaHttp) {
				return http('GET', 'chatbot/thread?visitorId=' + encodeURIComponent(visitor)).then(function (out) {
					asking = false;
					if (out.ok) thread(out);
					else add(out.message || 'The chat isn’t available.', true);
				});
			}
			connect();
			sock.emit('chat:hello', {}, function (out) {
				asking = false;
				// The WebSocket never opened: ask again over HTTP if the chat is open.
				if (out && out.retry) { if (isOpen) hello(); return; }
				if (out && out.ok) thread(out);
				else if (!viaHttp) add((out && out.message) || 'The chat isn’t available.', true);
			});
		};

		var ask = function (text, done) {
			if (viaHttp) return http('POST', 'chatbot/chat', { visitorId: visitor, message: text, page: location.pathname }).then(done);
			connect();
			sock.emit('chat:send', { text: text, page: location.pathname }, function (out) {
				// The WebSocket never opened: the same message over HTTP.
				if (out && out.retry) return ask(text, done);
				done(out);
			});
		};

		var setOpen = function (on) {
			isOpen = on;
			if (!on && typeof stopMic === 'function') { stopMic(true); stopTalking(); }
			panel.classList.toggle('on', on);
			wrap.classList.toggle('open', on);
			launch.setAttribute('aria-expanded', on ? 'true' : 'false');
			launch.setAttribute('aria-label', on ? 'Close the chat' : 'Open the chat');
			if (on) {
				dot.classList.remove('on');
				store.set('mintChatOpened', '1');
				if (!loaded) hello();
				setTimeout(function () { if (!form.hidden) input.focus(); }, 50);
			}
		};

		launch.addEventListener('click', function () { setOpen(!isOpen); });
		$('.close').addEventListener('click', function () { setOpen(false); launch.focus(); });
		root.addEventListener('keydown', function (e) { if (e.key === 'Escape' && isOpen) { setOpen(false); launch.focus(); } });

		input.addEventListener('input', function () {
			send.disabled = busy || !input.value.trim();
			input.style.height = 'auto';
			input.style.height = Math.min(input.scrollHeight, 120) + 'px';
		});
		input.addEventListener('keydown', function (e) {
			if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('form').requestSubmit ? $('form').requestSubmit() : submit(e); }
		});
		var submit = function (e) {
			e.preventDefault();
			var text = input.value.trim();
			if (!text || busy) return;
			var byVoice = voiceReply;
			voiceReply = false;
			stopTalking();
			busy = true;
			send.disabled = true;
			mic.disabled = true;
			input.value = '';
			input.style.height = 'auto';
			add({ role: 'user', text: text });
			showTyping(true);
			ask(text, function (out) {
				busy = false;
				mic.disabled = false;
				showTyping(false);
				send.disabled = !input.value.trim();
				if (!out || !out.ok) { if (byVoice && typeof setVc === 'function') setVc('idle'); return add((out && out.message) || 'No answer — try again.', true); }
				store.set('mintChatThread', '1');
				if (out.reply) { add({ role: 'assistant', text: out.reply }); if (byVoice && isOpen) return speakReply(out.replyId, out.reply); }
				if (byVoice && typeof setVc === 'function') setVc('idle');
			});
		};
		$('form').addEventListener('submit', submit);

		/*
		 * Talk instead of typing (docs/voice). The project's own speech provider decides how:
		 *   hear 'server'   the visitor's voice is recorded here (16 kHz mono WAV, stops after a pause or 60 s), sent to
		 *                   /chatbot/talk, and Mint's provider turns it into text; the words appear as the visitor's message;
		 *   hear 'browser'  the browser's own speech recognition (Chrome, Edge, Safari); nothing is uploaded;
		 *   speak 'server'  the reply is played from /chatbot/speak/<message id> (only the bot's own messages);
		 *   speak 'browser' the browser reads it aloud.
		 * No voice setup (the hello has no voice.on) means no mic at all. Two layouts, switchable any time:
		 *   text   the usual box with a mic beside it that opens voice mode and starts listening;
		 *   voice  a big "Tap to talk" button and the words as they are heard; the bot answers out loud (muteable).
		 */
		var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
		var synth = window.speechSynthesis && window.SpeechSynthesisUtterance ? window.speechSynthesis : null;
		var V = about.voice && about.voice.on ? about.voice : null;
		var AC = window.AudioContext || window.webkitAudioContext;
		var serverHear = !!V && V.hear === 'server' && !!AC && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && !!window.fetch;
		var canMic = serverHear || (!!V && V.hear === 'browser' && !!SR);
		var serverSpeak = !!V && V.speak === 'server' && !!window.Audio;
		var browserSpeak = !!V && V.speak === 'browser' && !!synth;
		var rec = null, recorder = null, heard = '', micFailed = false, voiceReply = false, player = null;
		var mode = canMic && store.get('mintChatMode') === 'voice' ? 'voice' : 'text';
		var speakOn = store.get('mintChatSpeak') !== '0';
		var lang = function () { return document.documentElement.lang || navigator.language || 'en-US'; };
		var grow = function () {
			input.style.height = 'auto';
			input.style.height = Math.min(input.scrollHeight, 120) + 'px';
		};
		// What the voice button says: idle, listen, wait (Hades is answering) or speak.
		var setVc = function (st) {
			talk.classList.toggle('listen', st === 'listen');
			talk.classList.toggle('speak', st === 'speak');
			if (st !== 'listen') talk.classList.remove('lv');
			talk.disabled = st === 'wait';
			tl.textContent = { idle: 'Tap to talk', listen: 'Listening… tap to send', wait: name + ' is thinking…', speak: 'Speaking… tap to stop' }[st];
			mic.classList.toggle('on', st === 'listen');
			mic.setAttribute('aria-pressed', st === 'listen' ? 'true' : 'false');
			input.placeholder = st === 'listen' ? 'Listening…' : 'Write a message…';
			if (st === 'idle' || st === 'wait') cap.dataset.st = st;
		};
		var stopTalking = function () {
			if (synth) synth.cancel();
			if (player) { try { player.pause(); } catch (e) {} player.onended = player.onerror = null; player = null; }
		};
		var setMode = function (m) {
			mode = m;
			store.set('mintChatMode', m);
			form.hidden = m === 'voice';
			vc.hidden = m !== 'voice';
			if (m === 'text') { stopMic(true); stopTalking(); setVc('idle'); if (isOpen) input.focus(); }
		};
		var sayUi = function () {
			say.innerHTML = speakOn ? ICON_VOL : ICON_MUTE;
			say.setAttribute('aria-pressed', speakOn ? 'true' : 'false');
			say.setAttribute('aria-label', 'Hades speaks its replies when you talk: ' + (speakOn ? 'on' : 'off'));
		};
		/** Reads a reply aloud with the browser's voice (links left out), in the language the visitor spoke. */
		var speak = function (text) {
			var t = String(text).replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
			if (!browserSpeak || !speakOn || !t) return setVc('idle');
			stopTalking();
			var u = new SpeechSynthesisUtterance(t);
			u.lang = lang();
			u.onend = u.onerror = function () { setVc('idle'); };
			setVc('speak');
			synth.speak(u);
		};
		// A silent clip played on the visitor's tap lets the reply play later without the browser's autoplay block.
		var SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
		var primePlayer = function () {
			if (!serverSpeak || !speakOn || player) return;
			try { player = new Audio(SILENCE); var pr = player.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) { player = null; }
		};
		/** Plays one of the bot's own messages from Mint (the provider's voice). */
		var speakServer = function (id) {
			if (!id || !speakOn) return setVc('idle');
			var a = player || new Audio();
			player = a;
			a.onended = function () { if (player === a) { player = null; setVc('idle'); } };
			a.onerror = function () { if (player === a) { player = null; setVc('idle'); } };
			a.src = API + '/chatbot/speak/' + encodeURIComponent(id) + '?visitor=' + encodeURIComponent(visitor) + '&apiKey=' + encodeURIComponent(KEY);
			setVc('speak');
			var pr = a.play();
			if (pr && pr.catch) pr.catch(function () { if (player === a) { player = null; setVc('idle'); } });
		};
		var speakReply = function (id, text) {
			if (serverSpeak && id) return speakServer(id);
			if (browserSpeak) return speak(text);
			setVc('idle');
		};
		/** Voice has been switched off (or the day's limit is reached) while the chat is open: back to typing. */
		var voiceOff = function (message) {
			canMic = false; serverHear = false;
			mic.hidden = true; say.hidden = true;
			setMode('text');
			if (message) add(message, true);
		};

		/* ---- server hearing: record 16 kHz mono 16-bit WAV, stop after a pause ---- */
		var WORKLET = 'class P extends AudioWorkletProcessor{process(i){var c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true}}registerProcessor("mint-rec",P)';
		var toWav = function (chunks, inRate) {
			var n = 0; chunks.forEach(function (c) { n += c.length; });
			var all = new Float32Array(n), o = 0;
			chunks.forEach(function (c) { all.set(c, o); o += c.length; });
			var ratio = inRate / 16000, len = Math.floor(all.length / ratio), buf = new ArrayBuffer(44 + len * 2), v = new DataView(buf);
			var str = function (at, t) { for (var i = 0; i < t.length; i++) v.setUint8(at + i, t.charCodeAt(i)); };
			str(0, 'RIFF'); v.setUint32(4, 36 + len * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
			v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, len * 2, true);
			for (var i = 0; i < len; i++) {
				// Average the source samples this output sample covers (a cheap low-pass), then clamp to 16 bits.
				var a = Math.floor(i * ratio), b = Math.max(a + 1, Math.floor((i + 1) * ratio)), sum = 0;
				for (var j = a; j < b && j < all.length; j++) sum += all[j];
				var x = Math.max(-1, Math.min(1, sum / (b - a)));
				v.setInt16(44 + i * 2, x < 0 ? x * 32768 : x * 32767, true);
			}
			return new Blob([buf], { type: 'audio/wav' });
		};
		var stopRec = function (discard) {
			var r = recorder;
			if (!r || r.ended) return;
			r.ended = true;
			r.discard = !!discard;
			try { if (r.node) { r.node.disconnect(); if (r.node.port) r.node.port.onmessage = null; r.node.onaudioprocess = null; } } catch (e) {}
			try { r.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
			try { r.ctx.close(); } catch (e) {}
			clearTimeout(r.cap);
			recorder = null;
			talk.classList.remove('lv');
			cap.textContent = '';
			if (discard || !r.spoke || !r.chunks.length) {
				setVc('idle');
				if (!discard) add('Didn’t hear anything. Tap the mic and try again.', true);
				return;
			}
			sendRecording(toWav(r.chunks, r.ctx.sampleRate));
		};
		var startRec = function () {
			if (busy || recorder) return;
			stopTalking();
			primePlayer();
			var r = recorder = { ended: false, spoke: false, chunks: [], quiet: 0, floor: null, t0: Date.now(), loud: 0 };
			navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }).then(function (stream) {
				if (recorder !== r) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
				r.stream = stream;
				r.ctx = new AC();
				if (r.ctx.state === 'suspended') r.ctx.resume();
				var src = r.ctx.createMediaStreamSource(stream);
				// Each block of samples: keep it, measure its loudness, and decide when the visitor has finished.
				var onBlock = function (c) {
					if (r.ended) return;
					r.chunks.push(c);
					var sum = 0; for (var i = 0; i < c.length; i++) sum += c[i] * c[i];
					var rms = Math.sqrt(sum / c.length), dur = c.length / r.ctx.sampleRate;
					// The quietest level heard so far is the room's noise; speech is well above it (capped, in case the visitor starts talking at once).
					r.floor = r.floor === null ? rms : (rms < r.floor ? rms : r.floor * 1.002);
					var thr = Math.max(0.012, Math.min(r.floor * 3, 0.05));
					talk.style.setProperty('--lv', String(Math.min(1, rms * 9)));
					if (rms > thr) { r.loud += dur; r.quiet = 0; if (r.loud > 0.12) r.spoke = true; } else { r.quiet += dur; if (!r.spoke) r.loud = 0; }
					if (r.spoke && r.quiet > 1.2) stopRec(false);
					else if (!r.spoke && Date.now() - r.t0 > 9000) stopRec(false);
				};
				var viaScript = function () {
					var node = r.ctx.createScriptProcessor(4096, 1, 1);
					node.onaudioprocess = function (e) { onBlock(new Float32Array(e.inputBuffer.getChannelData(0))); };
					src.connect(node); node.connect(r.ctx.destination);
					r.node = node;
				};
				var go = function () {
					talk.classList.add('lv');
					setVc('listen'); talk.classList.add('lv');
					cap.textContent = '';
					r.cap = setTimeout(function () { stopRec(false); }, 60000);
				};
				var wl = null;
				try {
					if (r.ctx.audioWorklet && window.Blob && URL.createObjectURL) wl = r.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' })));
				} catch (e) { wl = null; }
				if (!wl) { viaScript(); return go(); }
				wl.then(function () {
					if (r.ended) return;
					var node = new AudioWorkletNode(r.ctx, 'mint-rec');
					var buf = [], len = 0;
					node.port.onmessage = function (e) {
						buf.push(e.data); len += e.data.length;
						if (len >= 2048) { var all = new Float32Array(len), o = 0; buf.forEach(function (b) { all.set(b, o); o += b.length; }); buf = []; len = 0; onBlock(all); }
					};
					src.connect(node);
					r.node = node;
					go();
				}, function () { if (!r.ended) { viaScript(); go(); } });
			}, function (err) {
				if (recorder === r) recorder = null;
				setVc('idle');
				add(err && (err.name === 'NotFoundError' || err.name === 'OverconstrainedError') ? 'No microphone found.' : 'The microphone is blocked. Allow it in your browser to talk to ' + name + '.', true);
			});
			setVc('listen');
		};
		/** Sends the recording; shows what was heard as the visitor's message, then the reply. */
		var sendRecording = function (wav) {
			busy = true;
			send.disabled = true;
			mic.disabled = true;
			setVc('wait');
			showTyping(true);
			var done = function () { busy = false; mic.disabled = false; showTyping(false); send.disabled = !input.value.trim(); };
			fetch(API + '/chatbot/talk?apiKey=' + encodeURIComponent(KEY), {
				method: 'POST',
				headers: { 'Content-Type': 'audio/wav', 'x-visitor': visitor },
				body: wav,
			}).then(function (res) {
				return res.json().catch(function () { return {}; }).then(function (out) { return { res: res, out: out }; });
			}, function () { return { res: { ok: false, status: 0 }, out: { message: 'You seem to be offline.' } }; }).then(function (a) {
				done();
				var res = a.res, out = a.out || {};
				if (!res.ok) {
					if (res.status === 409 && out.code === 'voice_off') return voiceOff('Voice isn’t available right now — you can keep typing.');
					setVc('idle');
					return add(out.message || 'Voice didn’t work — try again or type.', true);
				}
				if (!out.heard) { setVc('idle'); return add('Didn’t catch that. Tap the mic and try again.', true); }
				store.set('mintChatThread', '1');
				add({ role: 'user', text: out.heard });
				// The first message may have started the conversation: join its room so the team's replies arrive live.
				if (sock) sock.emit('chat:hello', {}, function () {});
				if (out.reply && out.reply.text) {
					add({ role: 'assistant', text: out.reply.text });
					if (isOpen && out.speak) return speakReply(out.reply.id, out.reply.text);
				}
				setVc('idle');
			});
		};

		/* ---- browser hearing: the browser's own speech recognition ---- */
		var stopMic = function (discard) {
			if (recorder) return stopRec(discard);
			if (discard) heard = '';
			if (rec) { try { rec.stop(); } catch (e) {} }
		};
		var startMic = function () {
			if (serverHear) return startRec();
			if (busy || rec) return;
			stopTalking();
			rec = new SR();
			rec.lang = lang();
			rec.interimResults = true;
			rec.continuous = false;
			rec.maxAlternatives = 1;
			heard = '';
			micFailed = false;
			rec.onstart = function () { input.value = ''; cap.textContent = ''; grow(); send.disabled = true; setVc('listen'); };
			rec.onresult = function (e) {
				var t = '';
				for (var i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
				heard = t;
				input.value = t;
				cap.textContent = t;
				grow();
			};
			rec.onerror = function (e) {
				var why = {
					'not-allowed': 'The microphone is blocked. Allow it in your browser to talk to ' + name + '.',
					'service-not-allowed': 'The microphone is blocked. Allow it in your browser to talk to ' + name + '.',
					'audio-capture': 'No microphone found.',
					'no-speech': 'Didn’t hear anything. Tap the mic and try again.',
					'network': 'Voice needs an internet connection.',
				}[e.error];
				if (why) { micFailed = true; add(why, true); }
			};
			rec.onend = function () {
				var text = heard.trim();
				rec = null;
				heard = '';
				cap.textContent = '';
				if (text && !micFailed) {
					input.value = text;
					grow();
					voiceReply = true;
					setVc('wait');
					if (form.requestSubmit) form.requestSubmit();
					else submit({ preventDefault: function () {} });
				} else {
					if (micFailed) input.value = '';
					setVc('idle');
					send.disabled = busy || !input.value.trim();
				}
			};
			try { rec.start(); } catch (e) { rec = null; setVc('idle'); }
		};
		var listening = function () { return !!(rec || recorder); };
		if (canMic) {
			mic.hidden = false;
			if (serverSpeak || browserSpeak) {
				say.hidden = false;
				sayUi();
				say.addEventListener('click', function () { speakOn = !speakOn; store.set('mintChatSpeak', speakOn ? '1' : '0'); if (!speakOn) { stopTalking(); } sayUi(); });
			}
			// In the text box the mic starts voice mode and listens at once; the keyboard button goes back to typing.
			mic.addEventListener('click', function () { if (listening()) return stopMic(false); setMode('voice'); startMic(); });
			talk.addEventListener('click', function () {
				if (listening()) stopMic(false);
				else if (talk.classList.contains('speak')) { stopTalking(); setVc('idle'); }
				else startMic();
			});
			kb.addEventListener('click', function () { setMode('text'); });
			setMode(mode);
		}

		window.MintChat = {
			open: function () { setOpen(true); },
			close: function () { setOpen(false); },
			toggle: function () { setOpen(!isOpen); },
		};

		// A visitor who has chatted before: connect now, so a team reply lights the button.
		if (store.get('mintChatThread')) { connect(); if (sock) hello(); }
		if (script.hasAttribute('data-open')) setOpen(true);
		else if (look.openAfter > 0 && !store.get('mintChatOpened')) setTimeout(function () { if (!isOpen) setOpen(true); }, look.openAfter * 1000);
	};

	var boot = function () {
		http('GET', 'chatbot').then(function (about) {
			if (about.ok) start(about);
		});
	};
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
	else boot();
})();
`;
