import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.resolve(__dirname, '../../data/instances.json');
const APP_SETTINGS_FILE = path.resolve(
	__dirname,
	'../../data/app-settings.json',
);

async function ensureStorage() {
	try {
		await fs.access(DATA_FILE);
	} catch {
		await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
		await fs.writeFile(DATA_FILE, '[]', 'utf8');
	}
}

async function ensureAppSettingsStorage() {
	try {
		await fs.access(APP_SETTINGS_FILE);
	} catch {
		await fs.mkdir(path.dirname(APP_SETTINGS_FILE), { recursive: true });
		const initial = {
			setupComplete: false,
			passwordSalt: '',
			passwordHash: '',
			authTokenHash: '',
			connectionHost: '',
			createdAt: null,
			updatedAt: null,
		};
		await fs.writeFile(
			APP_SETTINGS_FILE,
			JSON.stringify(initial, null, 2),
			'utf8',
		);
	}
}

export async function getInstances() {
	await ensureStorage();
	const raw = await fs.readFile(DATA_FILE, 'utf8');
	return JSON.parse(raw);
}

export async function saveInstances(instances) {
	await ensureStorage();
	await fs.writeFile(DATA_FILE, JSON.stringify(instances, null, 2), 'utf8');
}

export async function getAppSettings() {
	await ensureAppSettingsStorage();
	const raw = await fs.readFile(APP_SETTINGS_FILE, 'utf8');
	const parsed = JSON.parse(raw);
	return {
		setupComplete: Boolean(parsed?.setupComplete),
		passwordSalt: String(parsed?.passwordSalt || ''),
		passwordHash: String(parsed?.passwordHash || ''),
		authTokenHash: String(parsed?.authTokenHash || ''),
		connectionHost: String(parsed?.connectionHost || ''),
		createdAt: parsed?.createdAt || null,
		updatedAt: parsed?.updatedAt || null,
	};
}

export async function saveAppSettings(settings) {
	await ensureAppSettingsStorage();
	await fs.writeFile(
		APP_SETTINGS_FILE,
		JSON.stringify(settings, null, 2),
		'utf8',
	);
}
