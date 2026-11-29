import type { Server as HttpServer } from 'http';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { Server, Socket } from 'socket.io';
import ChatbotConversation from '../../models/tenancy/chatbotConversation.model.js';

/**
 * The chatbot's chat over socket.io (docs/chatbot): for answers that take longer than Heroku's 30-second limit on an
 * HTTP request — Mint's own Qwen on RunPod, whose worker can take a minute or more to start.
 *
 * Mint keeps the conversation (ChatbotConversation), not the AI. The browser sends only the new message; the server
 * adds the turns before it and sends the whole history each time, so RunPod's worker keeps no state between messages.
 * A turn is saved once the AI has answered it.
 *
 * The browser connects with its tenant token (`auth.token`, the same "Bearer …" it sends as `authorization`). Events,
 * each with an ack:
 *
 *   chatbot:history { project, conversationId? }        → { ok, conversationId, messages } (the latest one if no id)
 *   chatbot:new     { project }                         → { ok, conversationId } — a fresh, empty conversation
 *   chatbot:send    { project, conversationId?, text, draft? }
 *                                                       → { ok, conversationId, data } — data is chatbot/try's JSON
 *   any failure                                         → { ok: false, status, message, code? }
 *
 * `chatbot:send` hands the history to the server's own POST /tenant/api/p/<project>/chatbot/try over loopback,
 * carrying the token, so signing in, the project, its scope, the role check and the validation are the HTTP route's
 * own — nothing is copied here. Heroku's router never sees the loopback request, so it may wait as long as the AI
 * needs; socket.io's ping (every 25 s) keeps the socket inside Heroku's 55-second idle window meanwhile.
 */

const WAIT_MS = 200_000; // a little over the RunPod call's own 170 s
const HISTORY = 30; // turns sent to the AI — chatbot/try keeps the last 30 too
const MAX_TEXT = 2000;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

const secret = () => process.env.JWT_PRIVATE_KEY || 'fallback_key_12345_924542';

type Ack = (out: any) => void;
const fail = (ack: Ack, status: number, message: string, code?: string) => ack({ ok: false, status, message, ...(code && { code }) });

const projectOf = (body: any) => {
	const project = String(body?.project || '');
	return SLUG.test(project) ? project : null;
};

/** The user's conversation in this project: by id, or their latest. Never another user's. */
const findConversation = async (user: string, project: string, id?: any) => {
	if (id && mongoose.isValidObjectId(id)) return ChatbotConversation.findOne({ _id: id, user, project });
	if (id) return null;
	return ChatbotConversation.findOne({ user, project }).sort({ updatedAt: -1 });
};

const shown = (doc: any) => (doc?.messages || []).map((m: any) => ({ role: m.role, text: m.text, at: m.at }));

/** Ask chatbot/try with the whole history, as the signed-in user. */
const askRoute = async (socket: Socket, port: number | string, project: string, messages: any[], draft: any) => {
	const res = await fetch(`http://127.0.0.1:${port}/tenant/api/p/${encodeURIComponent(project)}/chatbot/try`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			authorization: socket.data.token,
			// So the request log and session records show the browser, not the loopback
			'user-agent': String(socket.handshake.headers['user-agent'] || 'socket.io'),
			'x-forwarded-for': String(socket.handshake.headers['x-forwarded-for'] || socket.handshake.address || ''),
		},
		body: JSON.stringify({ messages, draft }),
		signal: AbortSignal.timeout(WAIT_MS),
	});
	const out: any = await res.json().catch(() => null);
	return { res, out };
};

export const attachChatbotSocket = (server: HttpServer, port: number | string) => {
	const io = new Server(server, {
		path: '/socket.io',
		cors: { origin: true, credentials: false },
		// Polling would need sticky sessions across dynos; a websocket stays on the dyno it opened on.
		transports: ['websocket'],
		maxHttpBufferSize: 1e6,
	});

	// Who's connecting. Whether they may use this project's chatbot is the HTTP route's check, on every message.
	io.use((socket, next) => {
		const token = String(socket.handshake.auth?.token || '');
		if (!token.startsWith('Bearer ')) return next(new Error('Not authorized, no token'));
		try {
			const decoded: any = jwt.verify(token.slice(7).trim(), secret());
			if (!decoded?._id || !mongoose.isValidObjectId(decoded._id)) return next(new Error('Not authorized, token failed'));
			socket.data.token = token;
			socket.data.user = String(decoded._id);
			next();
		} catch {
			next(new Error('Not authorized, token failed'));
		}
	});

	io.on('connection', socket => {
		const user: string = socket.data.user;

		socket.on('chatbot:history', async (body: any, ack?: Ack) => {
			if (typeof ack !== 'function') return;
			const project = projectOf(body);
			if (!project) return fail(ack, 400, 'Which project? Open the chat inside a project.');
			try {
				const doc: any = await findConversation(user, project, body?.conversationId);
				ack({ ok: true, conversationId: doc ? String(doc._id) : null, messages: shown(doc) });
			} catch {
				fail(ack, 500, 'The chat history couldn’t be read.');
			}
		});

		socket.on('chatbot:new', async (body: any, ack?: Ack) => {
			if (typeof ack !== 'function') return;
			const project = projectOf(body);
			if (!project) return fail(ack, 400, 'Which project? Open the chat inside a project.');
			try {
				const doc: any = await ChatbotConversation.create({ user, project, messages: [] });
				ack({ ok: true, conversationId: String(doc._id) });
			} catch {
				fail(ack, 500, 'A new chat couldn’t be started.');
			}
		});

		socket.on('chatbot:send', async (body: any, ack?: Ack) => {
			if (typeof ack !== 'function') return;
			const project = projectOf(body);
			if (!project) return fail(ack, 400, 'Which project? Open the chat inside a project.');
			const text = String(body?.text || '').trim().slice(0, MAX_TEXT);
			if (!text) return fail(ack, 400, 'Write a message first.');
			try {
				let doc: any = await findConversation(user, project, body?.conversationId);
				if (!doc && body?.conversationId) return fail(ack, 404, 'That chat wasn’t found. Start a new one.', 'conversation_not_found');
				const history = shown(doc).slice(-(HISTORY - 1));
				const messages = [...history.map((m: any) => ({ role: m.role, text: m.text })), { role: 'user', text }];

				const { res, out } = await askRoute(socket, port, project, messages, body?.draft);
				if (!res.ok) return fail(ack, res.status, out?.message || 'No answer — try again.', out?.code);

				// Answered: keep the turn. The reply may be empty (refused, no fallback) — keep the question only then.
				const now = new Date();
				const turn: any[] = [{ role: 'user', text, at: now }];
				const reply = String(out?.reply || '').trim();
				if (reply) turn.push({ role: 'assistant', text: reply.slice(0, 20000), at: now });
				if (doc) {
					doc.messages.push(...turn);
					await doc.save();
				} else {
					doc = await ChatbotConversation.create({ user, project, messages: turn });
				}
				ack({ ok: true, conversationId: String(doc._id), data: out });
			} catch (e: any) {
				const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
				fail(ack, timedOut ? 504 : 502, timedOut ? 'The AI took too long to answer. Try again.' : 'No answer — try again.');
			}
		});
	});

	return io;
};
