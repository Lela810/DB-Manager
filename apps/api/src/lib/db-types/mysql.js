import { withInstanceConnection, sqlSafeIdentifier } from '../connectors.js';
import { safeSqlLiteral, sqlQuote } from './shared.js';
import * as mariadb from 'mariadb';

function normalizeJsonValue(value) {
	if (typeof value === 'bigint') {
		return Number(value);
	}
	if (Array.isArray(value)) {
		return value.map((item) => normalizeJsonValue(item));
	}
	if (value && typeof value === 'object') {
		return Object.fromEntries(
			Object.entries(value).map(([key, nested]) => [
				key,
				normalizeJsonValue(nested),
			]),
		);
	}
	return value;
}

async function withMysqlRoot(instance, handler) {
	const conn = await mariadb.createConnection({
		host: instance.host,
		port: Number(instance.port || 3306),
		user: 'root',
		password: instance.rootPassword || instance.password || 'rootpass',
		connectTimeout: 4000,
		allowPublicKeyRetrieval: true,
	});
	try {
		return await handler(conn);
	} finally {
		await conn.end();
	}
}

async function listDatabases(instance) {
	return withInstanceConnection(instance, async ({ conn }) => {
		const rows = await conn.query('SHOW DATABASES');
		return rows.map((row) => row.Database).filter(Boolean);
	});
}

async function listEntities(instance, database) {
	return withInstanceConnection(instance, async ({ conn }) => {
		const dbName = database || instance.database;
		if (!dbName) {
			return [];
		}
		const rows = await conn.query(
			`SELECT table_name FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name`,
			[dbName],
		);
		return rows.map((row) => Object.values(row)[0]);
	});
}

async function getData(instance, { entity, database, limit, offset }) {
	return withInstanceConnection(instance, async ({ conn }) => {
		const safeEntity = sqlSafeIdentifier(entity, 'mysql');
		const dbName = database || instance.database;
		const fromName = dbName
			? `${sqlQuote(dbName, 'mariadb')}.${safeEntity}`
			: safeEntity;
		const sql = `SELECT * FROM ${fromName} LIMIT ${Number(limit)} OFFSET ${Number(offset)}`;
		const rows = await conn.query(sql);
		return {
			rows: normalizeJsonValue(rows),
			count: rows.length,
		};
	});
}

async function runQuery(instance, query, params) {
	return withInstanceConnection(instance, async ({ conn }) => {
		const rows = await conn.query(String(query), params);
		return { rows: normalizeJsonValue(rows) };
	});
}

async function createDatabase(instance, name) {
	await withMysqlRoot(instance, async (conn) => {
		await conn.query(
			`CREATE DATABASE IF NOT EXISTS ${sqlQuote(name, 'mariadb')}`,
		);
		if (instance.user) {
			const safeUser = String(instance.user).replace(/'/g, "''");
			await conn.query(
				`GRANT ALL PRIVILEGES ON ${sqlQuote(name, 'mariadb')}.* TO '${safeUser}'@'%'`,
			);
		}
	});
	return { ok: true, name };
}

async function createTable(instance, { database, name }) {
	await withInstanceConnection(instance, async ({ conn }) => {
		const dbName = database || instance.database;
		if (!dbName) {
			throw new Error('Database name is required.');
		}
		await conn.query(
			`CREATE TABLE IF NOT EXISTS ${sqlQuote(dbName, 'mariadb')}.${sqlQuote(name, 'mariadb')} (id INT AUTO_INCREMENT PRIMARY KEY)`,
		);
	});
	return { ok: true, name };
}

async function dropDatabase(instance, name) {
	await withMysqlRoot(instance, async (conn) => {
		await conn.query(`DROP DATABASE IF EXISTS ${sqlQuote(name, 'mariadb')}`);
	});
	return { ok: true, name };
}

async function dropEntity(instance, { database, name }) {
	await withInstanceConnection(instance, async ({ conn }) => {
		const dbName = database || instance.database;
		if (!dbName) {
			throw new Error('Database name is required.');
		}
		await conn.query(
			`DROP TABLE IF EXISTS ${sqlQuote(dbName, 'mariadb')}.${sqlQuote(name, 'mariadb')}`,
		);
	});
	return { ok: true, name };
}

async function listUsers(instance) {
	return withMysqlRoot(instance, async (conn) => {
		const rows = await conn.query(
			'SELECT User AS username, Host AS host, plugin FROM mysql.user ORDER BY User, Host',
		);
		return rows
			.map((row) => ({
				username: row.username || row.User,
				host: row.host || row.Host || '%',
				plugin: row.plugin || row.Plugin || '',
			}))
			.filter((user) => user.username);
	});
}

async function createUser(instance, { username, password, host }) {
	await withMysqlRoot(instance, async (conn) => {
		const safeUser = safeSqlLiteral(username);
		const safeHost = safeSqlLiteral(host);
		const safePassword = safeSqlLiteral(password);
		await conn.query(
			`CREATE USER IF NOT EXISTS '${safeUser}'@'${safeHost}' IDENTIFIED BY '${safePassword}'`,
		);
	});
	return { ok: true, username, host };
}

async function updateUser(instance, { username, password, host }) {
	await withMysqlRoot(instance, async (conn) => {
		const safeUser = safeSqlLiteral(username);
		const safeHost = safeSqlLiteral(host);
		const safePassword = safeSqlLiteral(password);
		await conn.query(
			`ALTER USER '${safeUser}'@'${safeHost}' IDENTIFIED BY '${safePassword}'`,
		);
	});
	return { ok: true, username };
}

async function listPermissions(instance, { database }) {
	return withMysqlRoot(instance, async (conn) => {
		const rows = await conn.query(
			'SELECT User AS username, Host AS host FROM mysql.user ORDER BY User, Host',
		);

		const users = [];
		for (const row of rows) {
			const username = row.username || row.User;
			const host = row.host || row.Host || '%';
			if (!username) continue;
			const safeUser = safeSqlLiteral(username);
			const safeHost = safeSqlLiteral(host);
			const grants = await conn.query(
				`SHOW GRANTS FOR '${safeUser}'@'${safeHost}'`,
			);
			const grantsText = grants
				.map((item) => Object.values(item).join(' '))
				.join(' | ')
				.toUpperCase();
			const dbToken = `ON \`${database.toUpperCase()}\`.`;
			const hasAccess = grantsText.includes(dbToken);
			users.push({ username, host, database, hasAccess });
		}
		return users;
	});
}

async function setPermission(
	instance,
	{ username, host, database, hasAccess },
) {
	await withMysqlRoot(instance, async (conn) => {
		const safeUser = safeSqlLiteral(username);
		const safeHost = safeSqlLiteral(host);
		if (hasAccess) {
			await conn.query(
				`GRANT ALL PRIVILEGES ON \`${safeSqlLiteral(database)}\`.* TO '${safeUser}'@'${safeHost}'`,
			);
		} else {
			await conn.query(
				`REVOKE ALL PRIVILEGES, GRANT OPTION ON \`${safeSqlLiteral(database)}\`.* FROM '${safeUser}'@'${safeHost}'`,
			);
		}
		await conn.query('FLUSH PRIVILEGES');
	});
	return { ok: true, username, database, hasAccess };
}

export default {
	listDatabases,
	listEntities,
	getData,
	runQuery,
	createDatabase,
	createTable,
	dropDatabase,
	dropEntity,
	listUsers,
	createUser,
	updateUser,
	listPermissions,
	setPermission,
};
