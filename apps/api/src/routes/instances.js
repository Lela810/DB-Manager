import { Router } from 'express';
import { randomBytes } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import {
	sanitizeInstance,
	validateInstancePayload,
	withInstanceConnection,
} from '../lib/connectors.js';
import { getDbTypeModule } from '../lib/db-types/index.js';
import {
	closeManagedDbShellSession,
	createManagedDbShellSession,
	createManagedDbContainer,
	execManagedDbContainerCommand,
	getManagedDbConfigOptions,
	getManagedDbConfigFile,
	getManagedDbContainerLogs,
	getManagedDbContainerDetails,
	inspectManagedDbContainer,
	readManagedDbShellSessionOutput,
	removeManagedDbContainer,
	restartManagedDbContainer,
	startManagedDbContainer,
	stopManagedDbContainer,
	updateManagedDbConfigOptions,
	updateManagedDbConfigFile,
	writeManagedDbShellSessionInput,
} from '../lib/dockerManager.js';
import { collectInstanceMetrics } from '../lib/metrics.js';
import { getInstances, saveInstances } from '../lib/store.js';

const router = Router();

function createRootPassword() {
	return randomBytes(18).toString('base64url');
}

async function findInstanceById(id) {
	const instances = await getInstances();
	return {
		instances,
		index: instances.findIndex((item) => item.id === id),
	};
}

router.get('/', async (_req, res, next) => {
	try {
		const instances = await getInstances();

		let changed = false;
		for (const instance of instances) {
			if (instance.dockerManaged && instance.docker?.containerId) {
				const nextDocker = await inspectManagedDbContainer(instance.docker);
				if (nextDocker.status !== instance.docker.status) {
					instance.docker = nextDocker;
					instance.updatedAt = new Date().toISOString();
					changed = true;
				}
			}
		}

		if (changed) {
			await saveInstances(instances);
		}

		res.json(instances.map(sanitizeInstance));
	} catch (error) {
		next(error);
	}
});

router.post('/', async (req, res, next) => {
	try {
		const payload = req.body ?? {};
		const errors = validateInstancePayload(payload, false);
		if (errors.length) {
			return res.status(400).json({ errors });
		}

		const type = String(payload.type).toLowerCase().trim();
		const generatedSecret =
			type === 'mariadb' || type === 'mysql' ? createRootPassword() : '';
		const generatedInfluxPassword =
			type === 'influxdb' ? createRootPassword() : '';
		const effectivePassword =
			type === 'influxdb'
				? payload.password || generatedInfluxPassword
				: payload.password || '';

		const instance = {
			id: uuidv4(),
			name: String(payload.name).trim(),
			type,
			host: payload.host || '',
			port: payload.port || '',
			user:
				type === 'influxdb'
					? String(payload.name).trim()
					: (payload.user || ''),
			password: effectivePassword,
			database: payload.database || '',
			mongoUri: payload.mongoUri || '',
			dockerManaged: true,
			hostPort: payload.hostPort || '',
			rootPassword: type === 'influxdb' ? effectivePassword : generatedSecret,
			docker: null,
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		};

		const dockerMeta = await createManagedDbContainer(instance);
		instance.docker = dockerMeta;
		instance.host = dockerMeta.containerName;
		instance.port = String(dockerMeta.internalPort);
		instance.hostPort = String(dockerMeta.hostPort);

		const instances = await getInstances();
		instances.push(instance);
		await saveInstances(instances);

		res.status(201).json(sanitizeInstance(instance));
	} catch (error) {
		next(error);
	}
});

router.put('/:id', async (req, res, next) => {
	try {
		const payload = req.body ?? {};
		const errors = validateInstancePayload(payload, true);
		if (errors.length) {
			return res.status(400).json({ errors });
		}

		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const existing = instances[index];
		const oldSettings = {
			type: existing.type,
			user: existing.user,
			password: existing.password,
			database: existing.database,
			hostPort: String(existing.hostPort || ''),
		};

		const updated = {
			...existing,
			...payload,
			dockerManaged: true,
			rootPassword: existing.rootPassword || '',
			password:
				payload.password === ''
					? existing.password
					: (payload.password ?? existing.password),
			updatedAt: new Date().toISOString(),
		};

		if (updated.type === 'influxdb') {
			updated.user = String(updated.name || '').trim();
			if (!updated.password) {
				updated.password = createRootPassword();
			}
			// Keep InfluxDB bootstrap password in sync with the managed instance password.
			updated.rootPassword = updated.password;
		}

		const nextSettings = {
			type: updated.type,
			user: updated.user,
			password: updated.password,
			database: updated.database,
			hostPort: String(updated.hostPort || ''),
		};

		const configChanged =
			oldSettings.type !== nextSettings.type ||
			oldSettings.user !== nextSettings.user ||
			oldSettings.password !== nextSettings.password ||
			oldSettings.database !== nextSettings.database ||
			oldSettings.hostPort !== nextSettings.hostPort;

		let warning;
		if (configChanged && existing.docker?.containerId) {
			await removeManagedDbContainer(existing.docker);
			const dockerMeta = await createManagedDbContainer(updated);
			updated.docker = dockerMeta;
			updated.host = dockerMeta.containerName;
			updated.port = String(dockerMeta.internalPort);
			updated.hostPort = String(dockerMeta.hostPort);
			warning =
				'Container was recreated and restarted due to settings changes.';
		}

		instances[index] = updated;
		await saveInstances(instances);

		res.json({
			instance: sanitizeInstance(updated),
			warning,
			restarted: Boolean(warning),
		});
	} catch (error) {
		next(error);
	}
});

router.delete('/:id', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		if (
			instances[index].dockerManaged &&
			instances[index].docker?.containerId
		) {
			await removeManagedDbContainer(instances[index].docker);
		}

		instances.splice(index, 1);
		await saveInstances(instances);

		res.status(204).send();
	} catch (error) {
		next(error);
	}
});

router.post('/:id/start', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance.dockerManaged || !instance.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not managed as a Docker container.' });
		}

		instance.docker = await startManagedDbContainer(instance.docker);
		instance.updatedAt = new Date().toISOString();
		await saveInstances(instances);

		res.json(sanitizeInstance(instance));
	} catch (error) {
		next(error);
	}
});

router.post('/:id/stop', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance.dockerManaged || !instance.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not managed as a Docker container.' });
		}

		instance.docker = await stopManagedDbContainer(instance.docker);
		instance.updatedAt = new Date().toISOString();
		await saveInstances(instances);

		res.json(sanitizeInstance(instance));
	} catch (error) {
		next(error);
	}
});

router.post('/:id/test', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		await withInstanceConnection(instances[index], async () => null);
		res.json({ ok: true });
	} catch (error) {
		next(error);
	}
});

router.get('/:id/metrics', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const metrics = await collectInstanceMetrics(instances[index]);
		res.json(metrics);
	} catch (error) {
		next(error);
	}
});

router.get('/:id/container-details', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance.dockerManaged || !instance.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not managed as a Docker container.' });
		}

		const details = await getManagedDbContainerDetails(instance.docker);
		res.json(details);
	} catch (error) {
		next(error);
	}
});

router.get('/:id/users', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		const dbType = getDbTypeModule(instance);
		const users = await dbType.listUsers(instance);

		res.json({ users });
	} catch (error) {
		next(error);
	}
});

router.post('/:id/users', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		const username = String(req.body?.username || '').trim();
		const password = String(req.body?.password || '');
		const host = String(req.body?.host || 'localhost').trim() || 'localhost';

		if (!username) {
			return res.status(400).json({ error: 'Username is required.' });
		}

		if (!password) {
			return res.status(400).json({ error: 'Password is required.' });
		}

		const dbType = getDbTypeModule(instance);
		const result = await dbType.createUser(instance, {
			username,
			password,
			host,
		});

		res.status(201).json(result);
	} catch (error) {
		next(error);
	}
});

router.put('/:id/users/:username', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		const username = String(req.params.username || '').trim();
		const password = String(req.body?.password || '');
		const host = String(req.body?.host || '%').trim() || '%';
		const database = String(req.body?.database || instance.database || 'admin');

		if (!username) {
			return res.status(400).json({ error: 'Username is required.' });
		}

		if (!password) {
			return res.status(400).json({ error: 'Password is required.' });
		}

		const dbType = getDbTypeModule(instance);
		const result = await dbType.updateUser(instance, {
			username,
			password,
			host,
			database,
		});

		res.json(result);
	} catch (error) {
		next(error);
	}
});

router.get('/:id/permissions', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		const database = String(req.query.database || '').trim();
		if (!database) {
			return res.status(400).json({ error: 'Database is required.' });
		}

		const dbType = getDbTypeModule(instance);
		const users = await dbType.listPermissions(instance, { database });

		res.json({ users });
	} catch (error) {
		next(error);
	}
});

router.put('/:id/permissions/:username', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		const username = String(req.params.username || '').trim();
		const host = String(req.body?.host || '%').trim() || '%';
		const database = String(
			req.query.database || req.body?.database || '',
		).trim();
		const hasAccess = Boolean(req.body?.hasAccess);

		if (!username) {
			return res.status(400).json({ error: 'Username is required.' });
		}

		if (!database) {
			return res.status(400).json({ error: 'Database is required.' });
		}

		const dbType = getDbTypeModule(instance);
		const result = await dbType.setPermission(instance, {
			username,
			host,
			database,
			hasAccess,
		});

		res.json(result);
	} catch (error) {
		next(error);
	}
});

router.get('/:id/logs', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance?.dockerManaged || !instance?.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not a managed container.' });
		}

		const tail = Math.min(Math.max(Number(req.query.tail || 300), 50), 2000);
		const logs = await getManagedDbContainerLogs(instance.docker, { tail });
		res.json({ logs, tail });
	} catch (error) {
		next(error);
	}
});

router.get('/:id/config-file', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance?.dockerManaged || !instance?.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not a managed container.' });
		}

		const result = await getManagedDbConfigFile(instance);
		res.json(result);
	} catch (error) {
		next(error);
	}
});

router.get('/:id/config-options', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance?.dockerManaged || !instance?.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not a managed container.' });
		}

		const result = await getManagedDbConfigOptions(instance);
		res.json(result);
	} catch (error) {
		next(error);
	}
});

router.put('/:id/config-file', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance?.dockerManaged || !instance?.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not a managed container.' });
		}

		const content = String(req.body?.content ?? '');
		if (!content.trim()) {
			return res.status(400).json({ error: 'Config content is required.' });
		}

		const result = await updateManagedDbConfigFile(instance, content);
		const shouldRestart = req.body?.restart !== false;
		if (shouldRestart) {
			instance.docker = await restartManagedDbContainer(instance.docker);
			instance.updatedAt = new Date().toISOString();
			await saveInstances(instances);
		}

		res.json({
			...result,
			restarted: shouldRestart,
		});
	} catch (error) {
		next(error);
	}
});

router.put('/:id/config-options', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance?.dockerManaged || !instance?.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not a managed container.' });
		}

		const values = req.body?.values;
		if (!values || typeof values !== 'object' || Array.isArray(values)) {
			return res.status(400).json({ error: 'values object is required.' });
		}

		const result = await updateManagedDbConfigOptions(instance, values);
		const shouldRestart = req.body?.restart !== false;
		if (shouldRestart) {
			instance.docker = await restartManagedDbContainer(instance.docker);
			instance.updatedAt = new Date().toISOString();
			await saveInstances(instances);
		}

		res.json({
			...result,
			restarted: shouldRestart,
		});
	} catch (error) {
		next(error);
	}
});

router.post('/:id/shell', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance?.dockerManaged || !instance?.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not a managed container.' });
		}

		const command = String(req.body?.command || '').trim();
		if (!command) {
			return res.status(400).json({ error: 'Command is required.' });
		}

		const result = await execManagedDbContainerCommand(
			instance.docker,
			command,
		);
		res.json(result);
	} catch (error) {
		next(error);
	}
});

router.post('/:id/shell/session', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance?.dockerManaged || !instance?.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not a managed container.' });
		}

		const session = await createManagedDbShellSession(instance);
		res.status(201).json(session);
	} catch (error) {
		next(error);
	}
});

router.get('/:id/shell/session/:sessionId/output', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance?.dockerManaged || !instance?.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not a managed container.' });
		}

		const since = Math.max(Number(req.query.since || 0), 0);
		res.json(readManagedDbShellSessionOutput(req.params.sessionId, since));
	} catch (error) {
		next(error);
	}
});

router.post('/:id/shell/session/:sessionId/input', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance?.dockerManaged || !instance?.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not a managed container.' });
		}

		if (req.body?.input === undefined) {
			return res.status(400).json({ error: 'Input is required.' });
		}

		res.json(
			writeManagedDbShellSessionInput(req.params.sessionId, req.body.input),
		);
	} catch (error) {
		next(error);
	}
});

router.delete('/:id/shell/session/:sessionId', async (req, res, next) => {
	try {
		const { instances, index } = await findInstanceById(req.params.id);
		if (index === -1) {
			return res.status(404).json({ error: 'Instance not found.' });
		}

		const instance = instances[index];
		if (!instance?.dockerManaged || !instance?.docker?.containerId) {
			return res
				.status(400)
				.json({ error: 'Instance is not a managed container.' });
		}

		closeManagedDbShellSession(req.params.sessionId);
		res.status(204).send();
	} catch (error) {
		next(error);
	}
});

export default router;
