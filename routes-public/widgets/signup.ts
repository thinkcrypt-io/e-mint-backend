/**
 * The Sign-up form (docs/marketing/EMAIL_SMS.md §20, ES-14), served at GET /public/widgets/signup.js and loaded by mint.js
 * when a page has `<div data-mint="signup"></div>`. Visitors leave an email and/or a phone number and become contacts in
 * Marketing. Layouts: `card`, `line` (a footer's one line) and `button` (opens the card). Which group they go in, and
 * whether an email has to be confirmed, stays on the server; its answer says which of the two thank-yous to show.
 */
export const SIGNUP_WIDGET_JS = `(function () {
	'use strict';
	var Mint = window.Mint;
	if (!Mint || !Mint.define) return;
	var el = Mint.ui.el;

	var CSS =
		'.line{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end}.line .field{flex:1 1 170px;margin:0;min-width:0}.line .btn{flex:0 0 auto}' +
		'.agree{margin:10px 0 0;font-size:12.5px;opacity:.75}.tick{display:flex;gap:8px;align-items:flex-start;margin:0 0 12px;font-size:13px;cursor:pointer}.tick input{width:16px;height:16px;margin:2px 0 0;flex:none}.line+.tick,.line .tick{margin:0;flex-basis:100%}' +
		'.error:empty{display:none}.line .error{flex-basis:100%;margin:0}.done{margin:0;font-size:15px;outline:none}.more{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}' +
		'.input[aria-invalid=true]{border-color:currentColor;outline:1px solid}';

	Mint.define('signup', {
		mount: function (host, ctx) {
			var t = ctx.texts, o = ctx.options;
			var body = Mint.ui.shadow(host, ctx.theme);
			body.parentNode.insertBefore(el('style', null, { text: CSS }), body);
			var open = false, said = '';
			var line = o.layout === 'line';

			function field(name, text, type, auto) {
				var id = 'm-' + name + '-' + Math.random().toString(36).slice(2, 8);
				return el('div', 'field', null, [el('label', 'label', { for: id, text: text }), el('input', 'input', { id: id, name: name, type: type, autocomplete: auto, maxlength: '255' })]);
			}

			function form() {
				if (said) return el('p', 'done', { role: 'status', tabindex: '-1', text: said });
				var began = Date.now();
				var f = el('form', '', { novalidate: 'novalidate' });
				var into = line ? el('div', 'line') : f;
				if (o.askName) into.appendChild(field('fullname', t.name, 'text', 'name'));
				if (o.ask !== 'phone') into.appendChild(field('email', t.email, 'email', 'email'));
				if (o.ask !== 'email') into.appendChild(field('phone', t.phone, 'tel', 'tel'));
				// Out of sight and out of the way of the keyboard and screen readers: only a script fills it in.
				var more = el('div', 'more', { 'aria-hidden': 'true' }, [el('input', '', { name: 'extra', type: 'text', tabindex: '-1', autocomplete: 'off' })]);
				var tick = null;
				if (o.tickBox) tick = el('label', 'tick', null, [el('input', '', { type: 'checkbox', name: 'agreed' }), el('span', '', { text: t.agree })]);
				var error = el('p', 'error', { role: 'alert' });
				var submit = el('button', line ? 'btn' : 'btn block', { type: 'submit', text: t.button });
				if (line) {
					into.appendChild(submit);
					if (tick) into.appendChild(tick);
					into.appendChild(error);
					f.appendChild(into);
				} else {
					if (tick) f.appendChild(tick);
					f.appendChild(error);
					f.appendChild(submit);
				}
				f.appendChild(more);
				if (!tick) f.appendChild(el('p', 'agree', { text: t.agree }));

				function wrong(message, on) {
					error.textContent = message;
					var at = on && f.elements[on];
					if (at) { at.setAttribute('aria-invalid', 'true'); at.focus(); }
				}
				f.onsubmit = function (e) {
					e.preventDefault();
					error.textContent = '';
					var data = { extra: f.elements.extra.value, took: Date.now() - began };
					['email', 'phone'].forEach(function (k) {
						if (!f.elements[k]) return;
						f.elements[k].removeAttribute('aria-invalid');
						if (f.elements[k].value.trim()) data[k] = f.elements[k].value.trim();
					});
					if (o.askName && f.elements.fullname.value.trim()) data.name = f.elements.fullname.value.trim();
					if (tick) data.agreed = f.elements.agreed.checked;
					if (Mint.preview) { said = t.thanks; return render(true); }
					submit.disabled = true;
					Mint.signUp(data).then(function (r) { said = r.confirm ? t.check : t.thanks; render(true); }, function (err) {
						submit.disabled = false;
						wrong(err.status ? err.message : 'That didn’t go through. Check your connection and try again.', err.code);
					});
				};
				return f;
			}

			function card() {
				return el('div', 'card', o.layout === 'button' ? { role: 'dialog', 'aria-label': t.title } : null, [el('h3', 'title', { text: t.title }), form()]);
			}

			function render(focus) {
				body.innerHTML = '';
				if (line) body.appendChild(form());
				else if (o.layout !== 'button') body.appendChild(card());
				else {
					var wrap = el('div', 'pop');
					var btn = el('button', 'btn', { type: 'button', 'aria-expanded': String(open), text: t.openButton });
					btn.onclick = function () { open = !open; render(); var first = body.querySelector(open ? '.card .input' : '.pop > .btn'); if (first) first.focus(); };
					wrap.appendChild(btn);
					if (open) wrap.appendChild(card());
					body.appendChild(wrap);
				}
				var done = focus && body.querySelector('.done');
				if (done) done.focus();
			}
			render();
			document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && open) { open = false; render(); body.querySelector('.btn').focus(); } });
		},
	});
})();
`;
