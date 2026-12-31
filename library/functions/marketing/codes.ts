import crypto from 'crypto';

/** The codes in a campaign's links (docs/marketing/EMAIL_SMS.md E7): 8 characters nobody mixes up or can guess, one per person. */

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
export const newCode = (length = 8) => Array.from({ length }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');

/** What follows the code: nothing (their stop page), a link's number, or `o` (the picture that says an email was opened). */
export const CODE = /^([a-hj-km-np-z2-9]{8})([1-9]\d{0,2}|o)?$/;
