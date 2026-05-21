import { withInstanceConnection, sqlSafeIdentifier } from '../connectors.js';
import { safePgIdentifier, safeSqlLiteral, sqlQuote } from './shared.js';

async function listDatabases(instance) {
	return withInstanceConnection(instance, async ({ client }) => {
		const rows = await client.query(
			'SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname',
		);
		return rows.rows.map((row) => row.datname).filter(Boolean);
	});
}

async function listEntities(instance, database) {
	return withInstanceConnection(instance, async ({ client }) => {
		const dbName = database || instance.database;
		if (dbName && dbName !== instance.database) {
			return [];
		}
		const rows = await client.query(
			"SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name",
		);
		return rows.rows.map((row) => row.table_name);
	});
}

async function getData(instance, { entity, database, limit, offset }) {
	return withInstanceConnection(instance, async ({ client }) => {
		const safeEntity = sqlSafeIdentifier(entity, 'postgres');
		const dbName = database || instance.database;
		if (dbName && dbName !== instance.database) {
			throw new Error(
				'For PostgreSQL, access is limited to the configured database.',
			);
		}
		const sql = `SELECT * FROM ${safeEntity} LIMIT ${Number(limit)} OFFSET ${Number(offset)}`;
		const rows = await client.query(sql);
		return { rows: rows.rows, count: rows.rowCount };
	});
}

async function runQuery(instance, query, params) {
	return withInstanceConnection(instance, async ({ client }) => {
		const rows = await client.query(String(query), params);
		return {
			rows: rows.rows,
			rowCount: rows.rowCount,
			command: rows.command,
		};
	});
}

async function createDatabase(instance, name) {
	await withInstanceConnection(instance, async ({ client }) => {
		await client.query(`CREATE DATABASE ${sqlQuote(name, 'postgres')}`);
	});
	return { ok: true, name };
}

async function createTable(instance, { database, name }) {
	await withInstanceConnection(instance, async ({ client }) => {
		if (database && database !== instance.database) {
			throw new Error(
				'For PostgreSQL, access is limited to the configured database.',
			);
		}
		await client.query(
			`CREATE TABLE IF NOT EXISTS ${sqlQuote(name, 'postgres')} (id SERIAL PRIMARY KEY)`,
		);
	});
	return { ok: true, name };
}

async function dropDatabase(instance, name) {
	await withInstanceConnection(instance, async ({ client }) => {
		if (String(name) === String(instance.database)) {
			throw new Error(
				'Cannot delete the configured connection database while connected to it.',
			);
		}
		await client.query(
			`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
			[name],
		);
		await client.query(`DROP DATABASE IF EXISTS ${sqlQuote(name, 'postgres')}`);
	});
	return { ok: true, name };
}

async function dropEntity(instance, { database, name }) {
	await withInstanceConnection(instance, async ({ client }) => {
		if (database && database !== instance.database) {
			throw new Error(
				'For PostgreSQL, access is limited to the configured database.',
			);
		}
		await client.query(`DROP TABLE IF EXISTS ${sqlQuote(name, 'postgres')}`);
	});
	return { ok: true, name };
}

async function listUsers(instance) {
	return withInstanceConnection(instance, async ({ client }) => {
		const rows = await client.query(
			'SELECT rolname AS username, rolsuper, rolcreatedb, rolcreaterole, rolcanlogin FROM pg_roles WHERE rolcanlogin = true ORDER BY rolname',
		);
		return rows.rows.map((row) => ({
			username: row.username,
			host: null,
			isSuperuser: Boolean(row.rolsuper),
			canCreateDb: Boolean(row.rolcreatedb),
			canCreateRole: Boolean(row.rolcreaterole),
			canLogin: Boolean(row.rolcanlogin),
		}));
	});
}

async function createUser(instance, { username, password, host }) {
	await withInstanceConnection(instance, async ({ client }) => {
		const role = safePgIdentifier(username);
		const safePwd = safeSqlLiteral(password);
		await client.query(`CREATE ROLE ${role} WITH LOGIN PASSWORD '${safePwd}'`);
	});
	return { ok: true, username, host };
}

async function updateUser(instance, { username, password }) {
	await withInstanceConnection(instance, async ({ client }) => {
		const role = safePgIdentifier(username);
		const safePwd = safeSqlLiteral(password);
		await client.query(`ALTER ROLE ${role} WITH PASSWORD '${safePwd}'`);
	});
	return { ok: true, username };
}

async function listPermissions(instance, { database }) {
	return withInstanceConnection(instance, async ({ client }) => {
		const rows = await client.query(
			`SELECT rolname AS username, has_database_privilege(rolname, $1, 'CONNECT') AS has_access FROM pg_roles WHERE rolcanlogin = true ORDER BY rolname`,
			[database],
		);
		return rows.rows.map((row) => ({
			username: row.username,
			host: null,
			database,
			hasAccess: Boolean(row.has_access),
		}));
	});
}

async function setPermission(instance, { username, database, hasAccess }) {
	await withInstanceConnection(instance, async ({ client }) => {
		const role = safePgIdentifier(username);
		const db = safePgIdentifier(database);
		if (hasAccess) {
			await client.query(`GRANT CONNECT ON DATABASE ${db} TO ${role}`);
			return;
		}
		await client.query(`REVOKE CONNECT ON DATABASE ${db} FROM PUBLIC`);
		await client.query(`REVOKE CONNECT ON DATABASE ${db} FROM ${role}`);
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
