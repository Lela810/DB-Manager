import * as mariadb from 'mariadb';

export function safeSqlLiteral(value) {
	return String(value || '').replace(/'/g, "''");
}

export function safePgIdentifier(value) {
	const raw = String(value || '').trim();
	if (!/^[a-zA-Z0-9_]+$/.test(raw)) {
		throw new Error('Invalid PostgreSQL identifier.');
	}
	return `"${raw}"`;
}

export function sqlQuote(name, type) {
	const raw = String(name || '').trim();
	if (!/^[a-zA-Z0-9_]+$/.test(raw)) {
		throw new Error('Invalid database name.');
	}
	if (type === 'mariadb') {
		return `\`${raw}\``;
	}
	return `\"${raw}\"`;
}

export async function withMariaDbRoot(instance, handler) {
	const conn = await mariadb.createConnection({
		host: instance.host,
		port: Number(instance.port || 3306),
		user: 'root',
		password: instance.rootPassword || instance.password || 'rootpass',
		connectTimeout: 4000,
	});
	try {
		return await handler(conn);
	} finally {
		await conn.end();
	}
}
