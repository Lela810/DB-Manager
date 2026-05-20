import * as mariadb from 'mariadb';
import pg from 'pg';
import { MongoClient } from 'mongodb';

export const SUPPORTED_TYPES = ['mariadb', 'postgres', 'mongodb'];

export function normalizeType(type) {
	if (!type) {
		return '';
	}
	return String(type).toLowerCase().trim();
}

export function validateInstancePayload(payload, partial = false) {
	const errors = [];
	const type = normalizeType(payload.type);
	const dockerManaged =
		payload.dockerManaged === undefined ? true : Boolean(payload.dockerManaged);

	if (!partial || payload.name !== undefined) {
		if (!payload.name || String(payload.name).trim().length < 2) {
			errors.push('Name must be at least 2 characters.');
		}
	}

	if (!partial || payload.type !== undefined) {
		if (!SUPPORTED_TYPES.includes(type)) {
			errors.push('Type must be mariadb, postgres, or mongodb.');
		}
	}

	if (type === 'mongodb') {
		if (
			!partial ||
			payload.mongoUri !== undefined ||
			payload.host !== undefined
		) {
			if (dockerManaged) {
				return errors;
			}
			const hasUri = !!payload.mongoUri;
			const hasHost = !!payload.host;
			if (!hasUri && !hasHost) {
				errors.push('MongoDB requires either mongoUri or host.');
			}
		}
	} else if (type) {
		const required = dockerManaged
			? ['hostPort', 'user', 'database']
			: ['host', 'port', 'user', 'database'];
		for (const field of required) {
			if ((!partial || payload[field] !== undefined) && !payload[field]) {
				errors.push(`${field} is required.`);
			}
		}
	}

	return errors;
}

function toMongoUri(instance) {
	if (instance.mongoUri) {
		return instance.mongoUri;
	}

	const auth = instance.user
		? `${encodeURIComponent(instance.user)}:${encodeURIComponent(instance.password || '')}@`
		: '';
	const host = instance.host || 'localhost';
	const port = instance.port || 27017;
	const db = instance.database || 'admin';

	// For authenticated connections, always specify authSource=admin to ensure proper authentication
	const authSource = instance.user ? '?authSource=admin' : '';
	return `mongodb://${auth}${host}:${port}/${db}${authSource}`;
}

export function sanitizeInstance(instance) {
	return {
		...instance,
		password: undefined,
		rootPassword: undefined,
		mongoUri: instance.mongoUri ? '***' : undefined,
		hasPassword: Boolean(instance.password),
		hasMongoUri: Boolean(instance.mongoUri),
	};
}

export function sqlSafeIdentifier(input, type) {
	const raw = String(input || '').trim();
	if (!/^[a-zA-Z0-9_.]+$/.test(raw)) {
		throw new Error('Invalid identifier.');
	}

	const parts = raw.split('.');
	if (type === 'mariadb') {
		return parts.map((part) => `\`${part}\``).join('.');
	}
	return parts.map((part) => `\"${part}\"`).join('.');
}

export async function withInstanceConnection(instance, handler) {
	const type = normalizeType(instance.type);

	if (type === 'mariadb') {
		const conn = await mariadb.createConnection({
			host: instance.host,
			port: Number(instance.port || 3306),
			user: instance.user,
			password: instance.password,
			database: instance.database,
			connectTimeout: 4000,
		});
		try {
			return await handler({ type, conn });
		} finally {
			await conn.end();
		}
	}

	if (type === 'postgres') {
		const client = new pg.Client({
			host: instance.host,
			port: Number(instance.port || 5432),
			user: instance.user,
			password: instance.password,
			database: instance.database,
			connectionTimeoutMillis: 4000,
		});
		await client.connect();
		try {
			return await handler({ type, client });
		} finally {
			await client.end();
		}
	}

	if (type === 'mongodb') {
		const uri = toMongoUri(instance);
		const client = new MongoClient(uri, { serverSelectionTimeoutMS: 4000 });
		await client.connect();
		const db = client.db(instance.database || undefined);
		try {
			return await handler({ type, client, db });
		} finally {
			await client.close();
		}
	}

	throw new Error('Unsupported database type.');
}
