/** What the gateways share: errors from before a request left, when the address couldn't be found or refused the connection. */
const NEVER_LEFT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'CERT_HAS_EXPIRED']);
export const neverLeft = (e: any) => NEVER_LEFT.has(e?.cause?.code || e?.code || '');

/** A smoke test's stand-in for a gateway — ignored in production. */
export const stubOf = (name: string) => (process.env.NODE_ENV !== 'production' && process.env[name]?.replace(/\/$/, '')) || '';
