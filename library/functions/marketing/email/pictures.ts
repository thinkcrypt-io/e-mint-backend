import sharp from 'sharp';
import File from '../../../models/admin-file/model.js';
import { getS3, resolveUploadFolder } from '../../../../routes-admin/file/media.helpers.js';
import { ImageLoader } from '../../pdfTemplates/images.js';
import { TenancyError } from '../../tenancy.function.js';
import { cleanImage } from './clean.js';

/**
 * Pictures made for email (docs/marketing/EMAIL_SMS.md §23). What the media library keeps is WebP, which Outlook on Windows doesn't
 * show, so a picture that's picked, dropped or cut gets a copy of its own: JPEG, or PNG where something shows through, at most
 * 1200 px wide (twice an email's width). The one it was made from stays as it is.
 */

const WIDEST = 1200;
export const MAX_BYTES = 10 * 1024 * 1024;
/** A moving GIF stays one, if it isn't heavy. */
const GIF_BYTES = 2 * 1024 * 1024;

type Crop = { x: number; y: number; width: number; height: number };
type Change = { crop?: Crop; turn?: number; flip?: boolean };

const bad = (message: string): never => {
	throw new TenancyError(400, message);
};

/** Turned clockwise, then flipped left to right, then cut: `crop` in shares of what that gives, 0 to 1. */
const changeOf = (body: any): Change => {
	const turn = Number(body?.turn) || 0;
	if (![0, 90, 180, 270].includes(turn)) return bad('A picture turns by 90, 180 or 270.');
	const c = body?.crop;
	if (!c) return { turn, flip: !!body?.flip };
	const [x, y, width, height] = [c.x, c.y, c.width, c.height].map(Number);
	if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width < 0.01 || height < 0.01 || x + width > 1.001 || y + height > 1.001) return bad('That part isn’t inside the picture.');
	return { turn, flip: !!body?.flip, crop: { x, y, width, height } };
};

const isGif = (b: Buffer) => b.subarray(0, 4).toString('latin1') === 'GIF8';

const make = async (from: Buffer, { crop, turn, flip }: Change): Promise<{ data: Buffer; ext: string; type: string; width: number; height: number }> => {
	try {
		if (isGif(from) && !crop && !turn && !flip && from.length <= GIF_BYTES) {
			const { width = 0, pageHeight, height = 0 } = await sharp(from, { animated: true }).metadata();
			return { data: from, ext: 'gif', type: 'image/gif', width, height: pageHeight || height };
		}
		// A phone's photo says which way is up in a note; it's turned for real, then as asked.
		const up = await sharp(from, { limitInputPixels: 60_000_000 }).rotate().toBuffer({ resolveWithObject: true });
		const round = turn ? await sharp(up.data).rotate(turn).toBuffer({ resolveWithObject: true }) : up;
		const turned = flip ? await sharp(round.data).flop().toBuffer({ resolveWithObject: true }) : round;
		let image = sharp(turned.data);
		if (crop) {
			const [w, h] = [turned.info.width, turned.info.height];
			const left = Math.min(w - 1, Math.round(crop.x * w));
			const top = Math.min(h - 1, Math.round(crop.y * h));
			image = image.extract({ left, top, width: Math.max(1, Math.min(w - left, Math.round(crop.width * w))), height: Math.max(1, Math.min(h - top, Math.round(crop.height * h))) });
		}
		const clear = !(await sharp(turned.data).stats()).isOpaque;
		const sized = image.resize({ width: WIDEST, withoutEnlargement: true });
		const { data, info } = await (clear ? sized.png({ compressionLevel: 9 }) : sized.jpeg({ quality: 84 })).toBuffer({ resolveWithObject: true });
		return { data, ext: clear ? 'png' : 'jpg', type: clear ? 'image/png' : 'image/jpeg', width: info.width, height: info.height };
	} catch {
		return bad('This picture couldn’t be read. Use a JPG, PNG, WebP or GIF.');
	}
};

/** POST /email/pictures — a file (`image`), or { src } with { crop, turn, flip }: the copy an email uses. */
export const emailPicture = async (req: any) => {
	const src = req.file ? undefined : cleanImage(req.body?.src) ?? bad('A picture’s address starts with https://.');
	const change = changeOf(typeof req.body?.change === 'string' ? JSON.parse(req.body.change) : req.body);
	const from: Buffer | null = req.file ? req.file.buffer : await new ImageLoader().load(src!);
	if (!from) return bad('Mint couldn’t get this picture from its address. Save it, and upload it here.');
	const { data, ext, type, width, height } = await make(from, change);
	// A file's name arrives byte by byte; it's UTF-8.
	const base = ((req.file && Buffer.from(req.file.originalname, 'latin1').toString('utf8')) || decodeURIComponent(new URL(src!).pathname.split('/').pop() || '')).replace(/^\d{13}_/, '').replace(/\.\w+$/, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 50);
	const key = `${Date.now()}_${base || 'picture'}.${ext}`;
	const up: any = await getS3().upload({ Bucket: process.env.S3_BUCKET_NAME!, Key: key, Body: data, ContentType: type, CacheControl: 'public, max-age=31536000' }).promise();
	const folder = await resolveUploadFolder('emails');
	await new File({ name: key, url: up.Location, key: up.Key, type, fileType: 'image', fileFolder: folder._id, bucket: up.Bucket, size: data.length, width, height, folder: folder.slug || 'emails' }).save();
	return { url: up.Location, width, height, size: data.length };
};
