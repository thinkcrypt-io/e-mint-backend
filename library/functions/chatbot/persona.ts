/**
 * Who the chatbot is. The owner names it (Mint → Chatbot → Name) and it speaks as that person: "Hello, my name is Doe…".
 * No name, or the old default "Assistant", means Hades. Shared by the system prompt (reply.ts) and what chat.js shows
 * (public.router.ts); the tenant panel's demo chat keeps its own copy of the sentence (chatbot/_components/draft.ts).
 */
export const DEFAULT_BOT_NAME = 'Hades';
const OLD_GREETING = 'Hi! How can I help you today?';

export const botName = (s: any): string => {
	const n = String(s?.name || '').trim();
	return !n || n.toLowerCase() === 'assistant' ? DEFAULT_BOT_NAME : n;
};

/** The owner's greeting ({name} is replaced), or the bot introducing itself. */
export const botGreeting = (s: any): string => {
	const g = String(s?.greeting || '').trim();
	const name = botName(s);
	if (g && g !== OLD_GREETING) return g.replace(/\{name\}/gi, name);
	return `Hi there, welcome! I'm ${name} 😊 I'd love to help you find exactly what you need. What are you looking for today?`;
};
