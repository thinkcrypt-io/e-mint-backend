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

	var ICON_CHAT = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
	var ICON_X = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
	var ICON_SEND = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>';

	/** Black or white, whichever reads on the colour. */
	var inkOn = function (hex) {
		var c = parseInt(hex.slice(1), 16), r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
		return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#111111' : '#ffffff';
	};

	var CSS = function (look) {
		var side = look.position === 'left' ? 'left' : 'right';
		var ink = inkOn(look.color);
		return [
			':host{all:initial}',
			'*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
			'.wrap{position:fixed;bottom:20px;' + side + ':20px;z-index:2147483000;display:flex;flex-direction:column;align-items:' + (side === 'left' ? 'flex-start' : 'flex-end') + ';gap:12px}',
			'.launch{display:flex;align-items:center;gap:10px;border:0;cursor:pointer;background:' + look.color + ';color:' + ink + ';height:56px;min-width:56px;padding:0 15px;border-radius:28px;box-shadow:0 6px 20px rgba(0,0,0,.18);font-size:15px;font-weight:600;position:relative}',
			'.launch:focus-visible,.send:focus-visible,.close:focus-visible{outline:3px solid ' + look.color + ';outline-offset:3px}',
			'.dot{position:absolute;top:4px;right:4px;width:12px;height:12px;border-radius:50%;background:#e5484d;border:2px solid #fff;display:none}',
			'.dot.on{display:block}',
			'.panel{width:370px;max-width:calc(100vw - 24px);height:560px;max-height:calc(100vh - 110px);background:#fff;color:#111;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.22);display:none;flex-direction:column;overflow:hidden}',
			'.panel.on{display:flex}',
			'.head{display:flex;align-items:center;gap:10px;padding:14px 14px 14px 18px;background:' + look.color + ';color:' + ink + '}',
			'.head b{flex:1;font-size:16px}',
			'.state{font-size:12px;opacity:.8;font-weight:400}',
			'.close{border:0;background:transparent;color:inherit;cursor:pointer;padding:4px;border-radius:8px;display:flex}',
			'.list{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:8px;background:#f7f7f8}',
			'.msg{max-width:84%;padding:9px 12px;border-radius:14px;font-size:14px;line-height:1.45;white-space:pre-wrap;word-wrap:break-word}',
			'.msg a{color:inherit;text-decoration:underline}',
			'.user{align-self:flex-end;background:' + look.color + ';color:' + ink + ';border-bottom-right-radius:4px}',
			'.assistant,.staff{align-self:flex-start;background:#fff;border:1px solid #e6e6e9;border-bottom-left-radius:4px}',
			'.who{display:block;font-size:11px;font-weight:600;opacity:.65;margin-bottom:2px}',
			'.note{align-self:center;font-size:12px;color:#6b6b73;text-align:center;padding:2px 8px}',
			'.typing{align-self:flex-start;display:none;gap:4px;padding:12px 14px;background:#fff;border:1px solid #e6e6e9;border-radius:14px}',
			'.typing.on{display:flex}',
			'.typing i{width:6px;height:6px;border-radius:50%;background:#9a9aa3;animation:b 1.2s infinite}',
			'.typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}',
			'@keyframes b{0%,60%,100%{opacity:.3}30%{opacity:1}}',
			'@media (prefers-reduced-motion:reduce){.typing i{animation:none}}',
			'form{display:flex;gap:8px;padding:10px;border-top:1px solid #ececef;background:#fff}',
			'textarea{flex:1;resize:none;border:1px solid #dcdce0;border-radius:12px;padding:9px 12px;font-size:14px;line-height:1.4;max-height:120px;color:#111;background:#fff}',
			'textarea:focus{outline:none;border-color:' + look.color + '}',
			'.send{border:0;border-radius:12px;width:42px;background:' + look.color + ';color:' + ink + ';cursor:pointer;display:flex;align-items:center;justify-content:center}',
			'.send:disabled{opacity:.45;cursor:default}',
			'.by{font-size:11px;color:#9a9aa3;text-align:center;padding:0 0 8px;background:#fff}',
			'@media (max-width:480px){.wrap.open{inset:0;gap:0}.wrap.open .launch{display:none}.wrap.open .panel{width:100vw;max-width:none;height:100%;max-height:none;border-radius:0}}',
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
		look.color = /^#[0-9a-fA-F]{6}$/.test(look.color || '') ? look.color : '#111111';
		var name = about.name || 'Assistant';

		var host = document.createElement('div');
		host.setAttribute('data-mint-chat', '');
		var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
		root.innerHTML =
			'<style>' + CSS(look) + '</style>' +
			'<div class="wrap">' +
			'<section class="panel" role="dialog" aria-label="Chat"><div class="head"><b></b><span class="state"></span><button class="close" type="button" aria-label="Close the chat">' + ICON_X + '</button></div>' +
			'<div class="list" role="log" aria-live="polite"><div class="typing" aria-label="Typing"><i></i><i></i><i></i></div></div>' +
			'<form><textarea rows="1" maxlength="1000" aria-label="Your message" placeholder="Write a message…"></textarea><button class="send" type="submit" aria-label="Send" disabled>' + ICON_SEND + '</button></form></section>' +
			'<button class="launch" type="button" aria-label="Open the chat" aria-expanded="false">' + ICON_CHAT + '<span class="lbl"></span><span class="dot"></span></button>' +
			'</div>';
		document.body.appendChild(host);

		var $ = function (s) { return root.querySelector(s); };
		var wrap = $('.wrap'), panel = $('.panel'), list = $('.list'), typing = $('.typing'), input = $('textarea'), send = $('.send'), launch = $('.launch'), dot = $('.dot'), state = $('.state');
		$('.head b').textContent = name;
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
			state.textContent = s === 'closed' ? 'Reconnecting…' : '';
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
			panel.classList.toggle('on', on);
			wrap.classList.toggle('open', on);
			launch.setAttribute('aria-expanded', on ? 'true' : 'false');
			launch.innerHTML = '';
			launch.insertAdjacentHTML('beforeend', on ? ICON_X : ICON_CHAT);
			if (!on && look.label) { var l = document.createElement('span'); l.textContent = look.label; launch.appendChild(l); }
			launch.appendChild(dot);
			launch.setAttribute('aria-label', on ? 'Close the chat' : 'Open the chat');
			if (on) {
				dot.classList.remove('on');
				store.set('mintChatOpened', '1');
				if (!loaded) hello();
				setTimeout(function () { input.focus(); }, 50);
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
			busy = true;
			send.disabled = true;
			input.value = '';
			input.style.height = 'auto';
			add({ role: 'user', text: text });
			showTyping(true);
			ask(text, function (out) {
				busy = false;
				showTyping(false);
				send.disabled = !input.value.trim();
				if (!out || !out.ok) return add((out && out.message) || 'No answer — try again.', true);
				store.set('mintChatThread', '1');
				if (out.reply) add({ role: 'assistant', text: out.reply });
			});
		};
		$('form').addEventListener('submit', submit);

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
