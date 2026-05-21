import {
	randomBytes,
	scrypt as scryptCallback,
	timingSafeEqual,
	createHash,
} from 'crypto';
import { promisify } from 'util';

const scrypt = promisify(scryptCallback);

export function normalizeConnectionHost(input) {
	const value = String(input || '').trim();
	if (!value) {
		return '';
	}
	if (value.length > 255) {
		return '';
	}
	if (/[^a-zA-Z0-9.-]/.test(value)) {
		return '';
	}
	return value;
}

export async function hashPassword(password, salt) {
	const derived = await scrypt(password, salt, 64);
	return Buffer.from(derived).toString('hex');
}

export async function createPasswordDigest(password) {
	const salt = randomBytes(16).toString('hex');
	const hash = await hashPassword(password, salt);
	return { salt, hash };
}

export async function verifyPassword(password, salt, expectedHash) {
	if (!password || !salt || !expectedHash) {
		return false;
	}
	const candidate = await hashPassword(password, salt);
	const expectedBuffer = Buffer.from(String(expectedHash), 'hex');
	const candidateBuffer = Buffer.from(candidate, 'hex');
	if (expectedBuffer.length !== candidateBuffer.length) {
		return false;
	}
	return timingSafeEqual(expectedBuffer, candidateBuffer);
}

export function createSessionToken() {
	return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token) {
	return createHash('sha256')
		.update(String(token || ''))
		.digest('hex');
}

export function readBearerToken(authHeader) {
	const value = String(authHeader || '').trim();
	if (!value.toLowerCase().startsWith('bearer ')) {
		return '';
	}
	return value.slice(7).trim();
}
