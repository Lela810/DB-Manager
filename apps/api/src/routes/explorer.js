import { Router } from 'express';
import { getDbTypeModule } from '../lib/db-types/index.js';
import { getInstances } from '../lib/store.js';

const router = Router();

async function loadInstance(id) {
	const instances = await getInstances();
	const instance = instances.find((item) => item.id === id);
	if (!instance) {
		const error = new Error('Instance not found.');
		error.statusCode = 404;
		throw error;
	}
	return instance;
}

router.get('/:id/databases', async (req, res, next) => {
	try {
		const instance = await loadInstance(req.params.id);
		const dbType = getDbTypeModule(instance);
		const databases = await dbType.listDatabases(instance);

		res.json({ databases });
	} catch (error) {
		next(error);
	}
});

router.get('/:id/entities', async (req, res, next) => {
	try {
		const instance = await loadInstance(req.params.id);
		const database = String(req.query.database || '').trim();
		const dbType = getDbTypeModule(instance);
		const entities = await dbType.listEntities(instance, database);

		res.json({ entities });
	} catch (error) {
		next(error);
	}
});

router.get('/:id/data', async (req, res, next) => {
	try {
		const instance = await loadInstance(req.params.id);
		const entity = String(req.query.entity || '').trim();
		const database = String(req.query.database || '').trim();
		const limit = Math.min(Number(req.query.limit || 100), 500);
		const offset = Math.max(Number(req.query.offset || 0), 0);

		if (!entity) {
			return res.status(400).json({ error: 'Missing entity parameter.' });
		}

		const dbType = getDbTypeModule(instance);
		const result = await dbType.getData(instance, {
			entity,
			database,
			limit,
			offset,
		});

		res.json(result);
	} catch (error) {
		next(error);
	}
});

router.post('/:id/query', async (req, res, next) => {
	try {
		const instance = await loadInstance(req.params.id);
		const query = req.body?.query;
		const params = Array.isArray(req.body?.params) ? req.body.params : [];

		if (!query) {
			return res.status(400).json({ error: 'Query is required.' });
		}

		const dbType = getDbTypeModule(instance);
		const result = await dbType.runQuery(instance, query, params);

		res.json(result);
	} catch (error) {
		next(error);
	}
});

router.post('/:id/databases', async (req, res, next) => {
	try {
		const instance = await loadInstance(req.params.id);
		const name = String(req.body?.name || '').trim();

		if (!/^[a-zA-Z0-9_]+$/.test(name)) {
			return res.status(400).json({ error: 'Invalid database name.' });
		}

		const dbType = getDbTypeModule(instance);
		const result = await dbType.createDatabase(instance, name);

		res.status(201).json(result);
	} catch (error) {
		next(error);
	}
});

router.delete('/:id/databases/:name', async (req, res, next) => {
	try {
		const instance = await loadInstance(req.params.id);
		const name = String(req.params.name || '').trim();
		if (!name) {
			return res.status(400).json({ error: 'Database name is required.' });
		}

		const dbType = getDbTypeModule(instance);
		if (typeof dbType.dropDatabase !== 'function') {
			return res
				.status(400)
				.json({ error: 'Database deletion is not supported for this type.' });
		}

		const result = await dbType.dropDatabase(instance, name);
		res.json(result || { ok: true, name });
	} catch (error) {
		next(error);
	}
});

router.post('/:id/tables', async (req, res, next) => {
	try {
		const instance = await loadInstance(req.params.id);
		const database = String(req.body?.database || '').trim();
		const name = String(req.body?.name || '').trim();

		if (!/^[a-zA-Z0-9_]+$/.test(name)) {
			return res.status(400).json({ error: 'Invalid table name.' });
		}

		const dbType = getDbTypeModule(instance);
		const result = await dbType.createTable(instance, { database, name });

		res.status(201).json(result);
	} catch (error) {
		next(error);
	}
});

router.delete('/:id/entities/:name', async (req, res, next) => {
	try {
		const instance = await loadInstance(req.params.id);
		const database = String(req.query.database || '').trim();
		const name = String(req.params.name || '').trim();
		if (!name) {
			return res.status(400).json({ error: 'Entity name is required.' });
		}

		const dbType = getDbTypeModule(instance);
		if (typeof dbType.dropEntity !== 'function') {
			return res
				.status(400)
				.json({ error: 'Entity deletion is not supported for this type.' });
		}

		const result = await dbType.dropEntity(instance, { database, name });
		res.json(result || { ok: true, name });
	} catch (error) {
		next(error);
	}
});

export default router;
