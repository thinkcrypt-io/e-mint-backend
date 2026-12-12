import express from 'express';
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import { compiledByRoute, syncDynamicModels } from '../dynamicModels.function.js';
import { isAccountingProject } from '../accountingPanel.function.js';
import { tenantPermissions } from '../tenantPermissions.function.js';
import { DocFonts, Face, faceFor, runsOf } from '../pdfTemplates/fonts.js';
import { ImageLoader } from '../pdfTemplates/images.js';

/**
 * Mint Accounting's quotation PDF (docs/accounting AC-08; DiziCashier's Quotation → Print / Print Without Price): the
 * "Price Quotation" laid out from DiziCashier's — company on top, the client's box (Client, Billing Address, Shipping
 * Address, Contact No), Quotation No / Date / Valid Until, the items table (SL · Item · Quantity · Price · Tax · Total
 * Amount), Sub Total / Total Tax / Discount / Total, and the client's acceptance signature — in a cleaner look: the
 * shop's logo, address, phone, email and VAT/BIN from Organization Info when they're filled in (left out when not),
 * an accent rule, a striped table, the total in words, and "Page x of y" at the foot.
 *
 *   POST /accounting/quotations/:id/pdf   { price?: boolean (default true), tz?: minutes (Date#getTimezoneOffset) }
 *
 * `price: false` is DiziCashier's "Print Without Price": SL · Item · Quantity only, no totals.
 * Text goes through the PDF templates' fonts (Inter, Noto Sans Bengali for ৳ and Bangla), so mixed text prints.
 */

const r2 = (n: any) => Math.round((Number(n) || 0) * 100) / 100;
const num = (n: any) => (Number.isFinite(Number(n)) ? Number(n) : 0);
const M = (route: string) => {
	const Model = compiledByRoute(route);
	if (!Model) throw Object.assign(new Error(`The books’ ${route} aren’t set up`), { status: 409 });
	return Model;
};
const isId = (v: any) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);
const idOf = (v: any) => String(v && typeof v === 'object' ? v._id || '' : v || '');

/** 1234.5 → "1,234.50". */
export const money = (n: any) => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (n: any) => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const pad = (n: number) => String(n).padStart(2, '0');
/** An instant as the viewer's dd/MM/yyyy (tz = minutes behind UTC). */
export const dayOf = (v: any, tz = 0) => {
	if (!v) return '';
	const d = new Date(new Date(v).getTime() - tz * 60000);
	return Number.isNaN(d.getTime()) ? '' : `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
};

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const underHundred = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const underThousand = (n: number) => {
	const h = Math.floor(n / 100);
	const r = n % 100;
	return [h ? `${ONES[h]} Hundred` : '', r ? `${h ? 'And ' : ''}${underHundred(r)}` : ''].filter(Boolean).join(' ');
};
/** Bangladeshi grouping (crore, lakh, thousand), as the sale invoice says it. */
const words = (n: number): string => {
	if (n === 0) return 'Zero';
	const parts: string[] = [];
	const crore = Math.floor(n / 10000000);
	if (crore) parts.push(`${words(crore)} Crore`);
	let rest = n % 10000000;
	const lakh = Math.floor(rest / 100000);
	if (lakh) parts.push(`${underHundred(lakh)} Lakh`);
	rest %= 100000;
	const thousand = Math.floor(rest / 1000);
	if (thousand) parts.push(`${underHundred(thousand)} Thousand`);
	rest %= 1000;
	if (rest) parts.push(underThousand(rest));
	return parts.join(' ');
};
/** 4500.5 → "Four Thousand Five Hundred Taka And Fifty Paisa Only". */
export const amountInWords = (n: any) => {
	const v = Math.abs(r2(n));
	const whole = Math.floor(v);
	const paisa = Math.round((v - whole) * 100);
	return `${words(whole)} Taka${paisa ? ` And ${underHundred(paisa)} Paisa` : ''} Only`;
};

/* ------------------------------------------------------------------ the sums */

export type QuotationLine = { name: string; unit: string; quantity: number; price: number; taxRate: number; total: number; tax: number };
export type QuotationSums = { lines: QuotationLine[]; subtotal: number; tax: number; discountAmount: number; discountLabel: string; total: number };

/**
 * The quotation's lines and totals as the books work them out (blueprint formulas: line total = quantity × price −
 * discount; total = subtotal + tax − discount, a percent discount taken from the subtotal). A line saved before lines
 * carried a tax rate gets the quotation's own rate (its tax amount over its subtotal), so the Tax column adds up.
 */
export const quotationSums = (q: any, units: Map<string, string> = new Map()): QuotationSums => {
	const items: any[] = Array.isArray(q?.items) ? q.items : [];
	const base = items.map(it => r2(num(it.quantity) * num(it.price) - num(it.discount)));
	const subtotal = r2(base.reduce((s, v) => s + v, 0));
	const savedTax = num(q?.taxAmount);
	const anyRate = items.some(it => it.taxRate !== undefined && it.taxRate !== null && it.taxRate !== '');
	const fallbackRate = !anyRate && savedTax && subtotal ? (savedTax / subtotal) * 100 : 0;
	const lines = items.map((it, i): QuotationLine => {
		const taxRate = anyRate ? num(it.taxRate) : fallbackRate;
		return {
			name: String(it.productName || ''),
			unit: units.get(idOf(it.product)) || '',
			quantity: num(it.quantity),
			price: num(it.price),
			taxRate,
			total: base[i],
			tax: r2((base[i] * taxRate) / 100),
		};
	});
	const tax = anyRate ? r2(lines.reduce((s, l) => s + l.tax, 0)) : r2(savedTax);
	const percent = q?.discountType === 'percent';
	const discountAmount = r2(percent ? (subtotal * num(q?.discount)) / 100 : num(q?.discount));
	const discountLabel = percent ? `Discount (${r2(q?.discount)}%)` : 'Discount';
	const computed = r2(subtotal + tax - discountAmount);
	const total = q?.total !== undefined && q?.total !== null && Math.abs(num(q.total) - computed) < 0.02 ? r2(q.total) : computed;
	return { lines, subtotal, tax, discountAmount, discountLabel, total };
};

/* ------------------------------------------------------------------ drawing */

const INK = '#111827';
const MUTED = '#6b7280';
const RULE = '#e5e7eb';
const ACCENT = '#0f766e';
const ACCENT_SOFT = '#f0fdfa';
const ZEBRA = '#f9fafb';

type TOpts = { size?: number; bold?: boolean; color?: string; width?: number; align?: 'left' | 'right' | 'center'; leading?: number };
type Piece = { text: string; face: Face; w: number };
type Line = { pieces: Piece[]; w: number };

/** Text in the template fonts: runs per face (৳ and Bangla to Noto), wrapped to a width, on one baseline per line. */
class Writer {
	fonts: DocFonts;
	constructor(private doc: PDFKit.PDFDocument) {
		this.fonts = new DocFonts(doc);
	}

	private faceOf(bold: boolean) {
		return faceFor('inter', bold ? 700 : 400, false);
	}

	private piecesOf(text: string, o: TOpts): Piece[] {
		const size = o.size || 9;
		return runsOf(text, this.faceOf(!!o.bold), !!o.bold).map(r => ({ text: r.text, face: r.face, w: this.fonts.width(r.text, r.face, size) }));
	}

	lines(raw: any, o: TOpts = {}): Line[] {
		const text = String(raw ?? '');
		const max = o.width || Infinity;
		const out: Line[] = [];
		for (const para of text.replace(/\r/g, '').split('\n')) {
			let line: Line = { pieces: [], w: 0 };
			const tokens = para.split(/(\s+)/).filter(t => t !== '');
			for (const tok of tokens) {
				const space = /^\s+$/.test(tok);
				if (space && !line.pieces.length) continue;
				const pieces = this.piecesOf(space ? ' ' : tok, o);
				const w = pieces.reduce((s, p) => s + p.w, 0);
				if (!space && line.pieces.length && line.w + w > max) {
					// Drop the trailing space before wrapping.
					const last = line.pieces[line.pieces.length - 1];
					if (last && last.text === ' ') {
						line.pieces.pop();
						line.w -= last.w;
					}
					out.push(line);
					line = { pieces: [], w: 0 };
				}
				if (space && line.w + w > max) continue;
				line.pieces.push(...pieces);
				line.w += w;
			}
			out.push(line);
		}
		return out;
	}

	lineHeight(o: TOpts = {}) {
		return (o.size || 9) * (o.leading || 1.35);
	}

	height(text: any, o: TOpts = {}) {
		return this.lines(text, o).length * this.lineHeight(o);
	}

	width(text: any, o: TOpts = {}) {
		return Math.max(0, ...this.lines(text, { ...o, width: undefined }).map(l => l.w));
	}

	/** Draws the text; returns the height used. */
	text(raw: any, x: number, y: number, o: TOpts = {}): number {
		const size = o.size || 9;
		const lh = this.lineHeight(o);
		const lines = this.lines(raw, o);
		const ascent = (f: Face) => this.fonts.vertical(f, size).ascent;
		lines.forEach((line, i) => {
			const top = y + i * lh + (lh - size * 1.2) / 2;
			const base = top + Math.max(size * 0.95, ...line.pieces.map(p => ascent(p.face)));
			let cx = x;
			if (o.width && o.align === 'right') cx = x + o.width - line.w;
			else if (o.width && o.align === 'center') cx = x + (o.width - line.w) / 2;
			for (const p of line.pieces) {
				this.fonts.use(p.face, size);
				this.doc.fillColor(o.color || INK).text(p.text, cx, base - ascent(p.face), { lineBreak: false });
				cx += p.w;
			}
		});
		return lines.length * lh;
	}
}

export type QuotationPdfInput = {
	quotation: any;
	customer: any;
	org: any;
	company: string;
	currency: string;
	units?: Map<string, string>;
	logo?: Buffer | null;
	price?: boolean;
	tz?: number;
	preparedBy?: string;
};

export const renderQuotationPdf = (input: QuotationPdfInput): Promise<Buffer> =>
	new Promise((resolve, reject) => {
		try {
			const { quotation: q, customer = {}, org = {}, currency } = input;
			const withPrice = input.price !== false;
			const tz = Number.isFinite(input.tz) ? Number(input.tz) : 0;
			const sums = quotationSums(q, input.units);
			const cur = currency || '৳';

			const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, info: { Title: `Quotation ${q?.code || ''}`.trim(), Author: input.company } });
			const chunks: Buffer[] = [];
			doc.on('data', c => chunks.push(c));
			doc.on('end', () => resolve(Buffer.concat(chunks)));
			const w = new Writer(doc);

			const PAGE_W = 595.28;
			const PAGE_H = 841.89;
			const L = 42;
			const R = PAGE_W - 42;
			const W = R - L;
			const BOTTOM = PAGE_H - 56;
			let y = 40;

			const newPage = () => {
				doc.addPage({ size: 'A4', margin: 0 });
				y = 40;
			};
			const room = (h: number) => {
				if (y + h > BOTTOM) newPage();
			};

			/* ── Header: logo + company (left), "Price Quotation" + its numbers (right) ── */
			const logoW = input.logo ? 64 : 0;
			let leftH = 0;
			if (input.logo) {
				try {
					doc.image(input.logo, L, y, { fit: [logoW, 56], valign: 'center' } as any);
					leftH = 56;
				} catch {
					/* an image pdfkit can't read prints nothing */
				}
			}
			const tx = L + (logoW ? logoW + 12 : 0);
			const tw = 270 - (logoW ? logoW + 12 : 0);
			let ly = y;
			ly += w.text(input.company, tx, ly, { size: 15, bold: true, width: tw });
			const contact = [org.contactNo && `Phone: ${org.contactNo}`, org.email && `Email: ${org.email}`].filter(Boolean).join('   ·   ');
			for (const t of [org.address, contact, org.vatNumber && `VAT/BIN: ${org.vatNumber}`].filter(Boolean)) ly += w.text(t, tx, ly + 1, { size: 8.5, color: MUTED, width: tw }) + 1;
			leftH = Math.max(leftH, ly - y);

			const RW = 210;
			const rx = R - RW;
			let ry = y;
			ry += w.text(withPrice ? 'PRICE QUOTATION' : 'QUOTATION', rx, ry, { size: 18, bold: true, color: ACCENT, width: RW, align: 'right' }) + 6;
			const meta: [string, string][] = [
				['Quotation No', q?.code || ''],
				['Date', dayOf(q?.date, tz)],
				['Valid Until', dayOf(q?.validUntil, tz) || '—'],
			];
			for (const [k, v] of meta) {
				w.text(k, rx + 50, ry, { size: 9, color: MUTED });
				w.text(v, rx, ry, { size: 9, bold: true, width: RW, align: 'right' });
				ry += 15;
			}
			y += Math.max(leftH, ry - y) + 12;
			doc.rect(L, y, W, 2).fill(ACCENT);
			y += 18;

			/* ── Prepared for ── */
			w.text('PREPARED FOR', L, y, { size: 8, bold: true, color: ACCENT });
			y += 14;
			const rows: [string, string][] = [
				['Client', customer.name || ''],
				['Billing Address', customer.address || ''],
				['Shipping Address', customer.shippingAddress || ''],
				['Contact No', q?.contactNo || customer.contactNo || ''],
			].filter(([k, v]) => k === 'Client' || String(v).trim()) as [string, string][];
			const KW = 118;
			const boxTop = y;
			rows.forEach(([k, v], i) => {
				const h = Math.max(22, w.height(v, { size: 9.5, width: W - KW - 20 }) + 10);
				doc.rect(L, y, KW, h).fill(ZEBRA);
				w.text(k, L + 10, y + 5, { size: 9, color: MUTED });
				w.text(v, L + KW + 10, y + 5, { size: 9.5, bold: i === 0, width: W - KW - 20 });
				y += h;
				if (i < rows.length - 1) doc.moveTo(L, y).lineTo(R, y).lineWidth(0.6).strokeColor(RULE).stroke();
			});
			doc.rect(L, boxTop, W, y - boxTop).lineWidth(0.8).strokeColor(RULE).stroke();
			doc.moveTo(L + KW, boxTop).lineTo(L + KW, y).lineWidth(0.6).strokeColor(RULE).stroke();
			y += 22;

			/* ── Items ── */
			w.text('ITEM(S)', L, y, { size: 8, bold: true, color: ACCENT });
			y += 14;
			type Col = { key: string; label: string; w: number; align: 'left' | 'right' };
			const fixedCols: Col[] = withPrice
				? [
						{ key: 'qty', label: 'Quantity', w: 72, align: 'right' },
						{ key: 'price', label: `Price (${cur})`, w: 78, align: 'right' },
						{ key: 'tax', label: `Tax (${cur})`, w: 66, align: 'right' },
						{ key: 'total', label: `Total (${cur})`, w: 92, align: 'right' },
				  ]
				: [{ key: 'qty', label: 'Quantity', w: 110, align: 'right' }];
			const SLW = 30;
			const itemW = W - SLW - fixedCols.reduce((s, c) => s + c.w, 0);
			const cols: Col[] = [{ key: 'sl', label: 'SL', w: SLW, align: 'left' }, { key: 'item', label: 'Item', w: itemW, align: 'left' }, ...fixedCols];
			const PADX = 7;
			const head = () => {
				doc.rect(L, y, W, 24).fill(ACCENT);
				let cx = L;
				for (const c of cols) {
					w.text(c.label, cx + PADX, y + 7, { size: 8.5, bold: true, color: '#ffffff', width: c.w - PADX * 2, align: c.align });
					cx += c.w;
				}
				y += 24;
			};
			room(24 + 26);
			head();
			sums.lines.forEach((l, i) => {
				const cells: Record<string, string> = {
					sl: String(i + 1),
					item: l.name,
					qty: `${qty(l.quantity)}${l.unit ? ` ${l.unit}` : ''}`,
					price: money(l.price),
					tax: money(l.tax),
					total: money(l.total + l.tax),
				};
				const h = Math.max(24, ...cols.map(c => w.height(cells[c.key], { size: 9, width: c.w - PADX * 2 }) + 12));
				if (y + h > BOTTOM) {
					newPage();
					head();
				}
				if (i % 2 === 1) doc.rect(L, y, W, h).fill(ZEBRA);
				let cx = L;
				for (const c of cols) {
					w.text(cells[c.key], cx + PADX, y + 6, { size: 9, width: c.w - PADX * 2, align: c.align, color: c.key === 'sl' ? MUTED : INK });
					cx += c.w;
				}
				y += h;
				doc.moveTo(L, y).lineTo(R, y).lineWidth(0.6).strokeColor(RULE).stroke();
			});
			if (!sums.lines.length) {
				w.text('No items', L + PADX, y + 7, { size: 9, color: MUTED });
				y += 26;
			}
			y += 14;

			/* ── Totals, in words (left) and the sums (right) ── */
			if (withPrice) {
				const TW = 236;
				const tx2 = R - TW;
				const sumRows: [string, string][] = [
					[`Sub Total (${cur})`, money(sums.subtotal)],
					[`Total Tax (${cur})`, money(sums.tax)],
					...(sums.discountAmount ? ([[`${sums.discountLabel} (${cur})`, `− ${money(sums.discountAmount)}`]] as [string, string][]) : []),
				];
				const totalsH = sumRows.length * 18 + 34;
				const wordsText = amountInWords(sums.total);
				const wordsW = W - TW - 24;
				room(Math.max(totalsH, w.height(wordsText, { size: 9, width: wordsW }) + 16));
				const top = y;
				for (const [k, v] of sumRows) {
					w.text(k, tx2 + 10, y, { size: 9, color: MUTED });
					w.text(v, tx2, y, { size: 9, width: TW - 10, align: 'right' });
					y += 18;
				}
				y += 4;
				doc.rect(tx2, y, TW, 28).fill(ACCENT_SOFT);
				doc.rect(tx2, y, 3, 28).fill(ACCENT);
				w.text(`Total (${cur})`, tx2 + 12, y + 7, { size: 11, bold: true, color: ACCENT });
				w.text(money(sums.total), tx2, y + 7, { size: 11, bold: true, width: TW - 10, align: 'right' });
				y += 28;
				w.text('Amount in words', L, top, { size: 8, color: MUTED });
				const wh = w.text(wordsText, L, top + 12, { size: 9, bold: true, width: wordsW });
				y = Math.max(y, top + 12 + wh) + 18;
			}

			/* ── Note ── */
			if (String(q?.note || '').trim()) {
				const nh = w.height(q.note, { size: 9, width: W });
				room(nh + 20);
				w.text('NOTE', L, y, { size: 8, bold: true, color: ACCENT });
				y += 13;
				y += w.text(q.note, L, y, { size: 9, width: W, color: '#374151' }) + 16;
			}

			/* ── Signatures: the client's acceptance (left), the shop's (right) ── */
			room(130);
			y += 14;
			w.text('Client’s Acceptance Signature', L, y, { size: 10, bold: true });
			const sigTop = y;
			y += 24;
			for (const k of ['Name', 'Designation', 'Date']) {
				w.text(k, L, y, { size: 9, color: MUTED });
				w.text(':', L + 76, y, { size: 9, color: MUTED });
				doc.moveTo(L + 90, y + 12).lineTo(L + 280, y + 12).dash(2.5, { space: 2.5 }).lineWidth(0.7).strokeColor('#9ca3af').stroke().undash();
				y += 26;
			}
			const sx = R - 190;
			const lineY = sigTop + 88;
			doc.moveTo(sx, lineY).lineTo(R, lineY).lineWidth(0.8).strokeColor(INK).stroke();
			w.text('Authorized Signature', sx, lineY + 5, { size: 9, bold: true, width: 190, align: 'center' });
			w.text(input.company, sx, lineY + 19, { size: 8.5, color: MUTED, width: 190, align: 'center' });

			/* ── Foot of every page ── */
			const range = doc.bufferedPageRange();
			const printed = dayOf(new Date(), tz);
			for (let i = range.start; i < range.start + range.count; i++) {
				doc.switchToPage(i);
				const fy = PAGE_H - 38;
				doc.moveTo(L, fy - 6).lineTo(R, fy - 6).lineWidth(0.6).strokeColor(RULE).stroke();
				const left = ['This is a computer generated quotation.', input.preparedBy && `Prepared by ${input.preparedBy}`, printed && `Printed ${printed}`].filter(Boolean).join('   ·   ');
				w.text(left, L, fy, { size: 7.5, color: MUTED, width: W - 80 });
				w.text(`Page ${i - range.start + 1} of ${range.count}`, R - 80, fy, { size: 7.5, color: MUTED, width: 80, align: 'right' });
			}
			doc.end();
		} catch (e) {
			reject(e);
		}
	});

/* ------------------------------------------------------------------ the route */

/** A safe file name for the download. */
const fileName = (code: string, price: boolean) => `${(code || 'quotation').replace(/[^\w.-]+/g, '-')}${price ? '' : '-without-price'}.pdf`;

export const quotationPdfRouter = () => {
	const router = express.Router();
	router.use(async (req: any, res: any, next: any) => {
		if (!isAccountingProject(req.project)) return res.status(404).json({ message: 'Only accounting projects have quotations' });
		await syncDynamicModels();
		next();
	});
	router.post('/:id/pdf', tenantPermissions(['view-quotations']), async (req: any, res: any) => {
		try {
			if (!isId(req.params.id)) return res.status(400).json({ message: 'That isn’t a quotation' });
			const q: any = await M('quotations').findById(req.params.id).lean();
			if (!q) return res.status(404).json({ message: 'That quotation isn’t in the books' });
			const productIds = (q.items || []).map((it: any) => idOf(it.product)).filter(isId);
			const [customer, org, settings, products]: any = await Promise.all([
				isId(idOf(q.customer)) ? M('traders').findById(idOf(q.customer), { name: 1, address: 1, shippingAddress: 1, contactNo: 1 }).lean() : null,
				M('organization-info').findOne({}).lean(),
				M('accounting-settings').findOne({}, { currency: 1 }).lean(),
				productIds.length ? M('products').find({ _id: { $in: productIds.map((i: string) => new mongoose.Types.ObjectId(i)) } }, { unit: 1 }).lean() : [],
			]);
			// Units by product: the unit's symbol, else its name.
			const unitIds = [...new Set((products as any[]).map(p => idOf(p.unit)).filter(isId))];
			const unitDocs: any[] = unitIds.length ? await M('units').find({ _id: { $in: unitIds } }, { name: 1, symbol: 1 }).lean() : [];
			const unitName = new Map(unitDocs.map(u => [String(u._id), u.symbol || u.name || '']));
			const units = new Map<string, string>((products as any[]).map(p => [String(p._id), unitName.get(idOf(p.unit)) || '']));
			const images = new ImageLoader();
			const logo = org?.logo ? await images.load(String(org.logo)) : null;
			const price = req.body?.price !== false && req.body?.price !== 'false';
			const pdf = await renderQuotationPdf({
				quotation: q,
				customer: customer || {},
				org: org || {},
				company: org?.name || req.project?.name || '',
				currency: settings?.currency || '৳',
				units,
				logo,
				price,
				tz: Number(req.body?.tz),
				preparedBy: req.user?.name || '',
			});
			res.setHeader('Content-Type', 'application/pdf');
			res.setHeader('Content-Disposition', `attachment; filename="${fileName(q.code, price)}"`);
			res.status(200).send(pdf);
		} catch (e: any) {
			console.error('quotation pdf:', e?.message);
			res.status(e?.status || 500).json({ message: e?.message || 'The quotation PDF couldn’t be made' });
		}
	});
	return router;
};
