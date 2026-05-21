import { withInstanceConnection } from '../connectors.js';

async function listDatabases(instance) {
	return withInstanceConnection(instance, async ({ client }) => {
		const out = await client.db().admin().listDatabases();
		return (out.databases || []).map((item) => item.name).filter(Boolean);
	});
}

async function listEntities(instance, database) {
	return withInstanceConnection(instance, async ({ client, db }) => {
		const targetDb = database ? client.db(database) : db;
		const rows = await targetDb.listCollections().toArray();
		return rows.map((item) => item.name);
	});
}

async function getData(instance, { entity, database, limit, offset }) {
	return withInstanceConnection(instance, async ({ client, db }) => {
		const targetDb = database ? client.db(database) : db;
		const rows = await targetDb
			.collection(entity)
			.find({})
			.skip(offset)
			.limit(limit)
			.toArray();
		return { rows, count: rows.length };
	});
}

async function runQuery(instance, query) {
	return withInstanceConnection(instance, async ({ db }) => {
		const command = typeof query === 'string' ? JSON.parse(query) : query;
		const collection = command.collection;
		if (!collection) {
			throw new Error('Mongo query requires a collection field.');
		}

		const action = command.action || 'find';
		if (action === 'find') {
			const docs = await db
				.collection(collection)
				.find(command.filter || {})
				.limit(command.limit || 100)
				.toArray();
			return { rows: docs };
		}
		if (action === 'insert') {
			const out = await db
				.collection(collection)
				.insertOne(command.document || {});
			return { acknowledged: out.acknowledged, insertedId: out.insertedId };
		}
		if (action === 'update') {
			const out = await db
				.collection(collection)
				.updateMany(command.filter || {}, command.update || {});
			return {
				matchedCount: out.matchedCount,
				modifiedCount: out.modifiedCount,
			};
		}
		if (action === 'delete') {
			const out = await db
				.collection(collection)
				.deleteMany(command.filter || {});
			return { deletedCount: out.deletedCount };
		}

		throw new Error('Mongo action must be find, insert, update, or delete.');
	});
}

async function createDatabase(instance, name) {
	await withInstanceConnection(instance, async ({ client }) => {
		const db = client.db(name);
		await db.createCollection('_init');
		await db.collection('_init').drop();
	});
	return { ok: true, name };
}

async function createTable(instance, { database, name }) {
	await withInstanceConnection(instance, async ({ client, db }) => {
		const targetDb = database ? client.db(database) : db;
		await targetDb.createCollection(name);
	});
	return { ok: true, name };
}

async function dropDatabase(instance, name) {
	await withInstanceConnection(instance, async ({ client }) => {
		const targetDb = client.db(name);
		await targetDb.dropDatabase();
	});
	return { ok: true, name };
}

async function dropEntity(instance, { database, name }) {
	await withInstanceConnection(instance, async ({ client, db }) => {
		const targetDb = database ? client.db(database) : db;
		try {
			await targetDb.collection(name).drop();
		} catch (error) {
			const codeName = String(error?.codeName || '').toLowerCase();
			const code = Number(error?.code || 0);
			if (codeName !== 'namespacenotfound' && code !== 26) {
				throw error;
			}
		}
	});
	return { ok: true, name };
}

async function listUsers(instance) {
	return withInstanceConnection(instance, async ({ client }) => {
		const out = await client.db('admin').command({ usersInfo: 1 });
		return (out.users || []).map((user) => ({
			username: user.user,
			host: user.db,
			roles: user.roles || [],
		}));
	});
}

async function createUser(instance, { username, password, host }) {
	await withInstanceConnection(instance, async ({ client }) => {
		await client
			.db('admin')
			.command({ createUser: username, pwd: password, roles: [] });
	});
	return { ok: true, username, host };
}

async function updateUser(instance, { username, password, database }) {
	await withInstanceConnection(instance, async ({ client }) => {
		await client.db(database).command({ updateUser: username, pwd: password });
	});
	return { ok: true, username };
}

async function listPermissions(instance, { database }) {
	return withInstanceConnection(instance, async ({ client }) => {
		const out = await client.db(database).command({ usersInfo: 1 });
		return (out.users || []).map((user) => ({
			username: user.user,
			host: user.db,
			database,
			hasAccess: (user.roles || []).some((role) => role.db === database),
			roles: user.roles || [],
		}));
	});
}

async function setPermission(instance, { username, database, hasAccess }) {
	await withInstanceConnection(instance, async ({ client }) => {
		if (hasAccess) {
			await client.db(database).command({
				grantRolesToUser: username,
				roles: [{ role: 'readWrite', db: database }],
			});
			return;
		}
		await client.db(database).command({
			revokeRolesFromUser: username,
			roles: [{ role: 'readWrite', db: database }],
		});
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
