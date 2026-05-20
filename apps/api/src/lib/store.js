import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.resolve(__dirname, '../../data/instances.json');

async function ensureStorage() {
	try {
		await fs.access(DATA_FILE);
	} catch {
		await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
		await fs.writeFile(DATA_FILE, '[]', 'utf8');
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
