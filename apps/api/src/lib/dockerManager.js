import { randomUUID } from 'crypto';
import net from 'net';
import Docker from 'dockerode';

const docker = new Docker({
	socketPath: process.env.DOCKER_SOCKET || '/var/run/docker.sock',
});

const NETWORK_NAME = process.env.DOCKER_DB_NETWORK || 'dbmanager-net';
const shellSessions = new Map();

function imageByType(type) {
	if (type === 'mariadb') return 'mariadb:11';
	if (type === 'postgres') return 'postgres:16-alpine';
	if (type === 'mongodb') return 'mongo:7';
	throw new Error('Unsupported DB type for Docker containers.');
}

function internalPortByType(type) {
	if (type === 'mariadb') return 3306;
	if (type === 'postgres') return 5432;
	if (type === 'mongodb') return 27017;
	throw new Error('Unsupported DB type.');
}

function volumePathByType(type) {
	if (type === 'mariadb') return '/var/lib/mysql';
	if (type === 'postgres') return '/var/lib/postgresql/data';
	if (type === 'mongodb') return '/data/db';
	throw new Error('Unsupported DB type.');
}

function sanitizeName(input) {
	return String(input || '')
		.toLowerCase()
		.replace(/[^a-z0-9_-]/g, '-')
		.replace(/-+/g, '-')
		.replace(/^-|-$/g, '');
}

async function ensureNetwork() {
	const networks = await docker.listNetworks({
		filters: { name: [NETWORK_NAME] },
	});
	if (!networks.length) {
		throw new Error(
			`Docker network ${NETWORK_NAME} was not found. Start the stack with docker compose first.`,
		);
	}
}

function followProgress(stream) {
	return new Promise((resolve, reject) => {
		docker.modem.followProgress(stream, (err, output) => {
			if (err) {
				reject(err);
				return;
			}
			resolve(output);
		});
	});
}

async function ensureImage(image) {
	try {
		await docker.getImage(image).inspect();
		return;
	} catch {
		const stream = await docker.pull(image);
		await followProgress(stream);
	}
}

function isPortAvailable(port) {
	return new Promise((resolve) => {
		const server = net.createServer();
		server.unref();
		server.once('error', () => resolve(false));
		server.once('listening', () => {
			server.close(() => resolve(true));
		});
		server.listen({ port, host: '0.0.0.0' });
	});
}

async function findNextAvailablePort(startPort) {
	let port = Number(startPort) || 0;
	if (port < 1) {
		port = 1024;
	}

	for (let attempts = 0; attempts < 200; attempts += 1, port += 1) {
		if (await isPortAvailable(port)) {
			return String(port);
		}
	}

	throw new Error('No available host port found.');
}

function envForContainer(instance) {
	if (instance.type === 'mariadb') {
		const rootPassword =
			instance.rootPassword || instance.password || 'rootpass';
		return [
			`MARIADB_ROOT_PASSWORD=${rootPassword}`,
			`MARIADB_DATABASE=${instance.database}`,
			`MARIADB_USER=${instance.user}`,
			`MARIADB_PASSWORD=${instance.password || ''}`,
		];
	}

	if (instance.type === 'postgres') {
		return [
			`POSTGRES_DB=${instance.database}`,
			`POSTGRES_USER=${instance.user}`,
			`POSTGRES_PASSWORD=${instance.password || ''}`,
		];
	}

	if (instance.type === 'mongodb') {
		const env = [];
		if (instance.user) {
			env.push(`MONGO_INITDB_ROOT_USERNAME=${instance.user}`);
			env.push(`MONGO_INITDB_ROOT_PASSWORD=${instance.password || ''}`);
		}
		return env;
	}

	return [];
}

export async function createManagedDbContainer(instance) {
	await ensureNetwork();

	const image = imageByType(instance.type);
	const internalPort = internalPortByType(instance.type);
	const requestedHostPort = String(instance.hostPort || internalPort);
	const hostPort = await findNextAvailablePort(requestedHostPort);
	const safeName = sanitizeName(instance.name || instance.id);
	const containerName = `dbm-${instance.type}-${safeName}-${instance.id.slice(0, 8)}`;
	const volumeName = `dbm-${instance.type}-data-${instance.id.slice(0, 12)}`;

	await ensureImage(image);

	const env = envForContainer(instance);
	const portKey = `${internalPort}/tcp`;

	const container = await docker.createContainer({
		name: containerName,
		Image: image,
		Env: env,
		ExposedPorts: {
			[portKey]: {},
		},
		HostConfig: {
			RestartPolicy: { Name: 'unless-stopped' },
			PortBindings: {
				[portKey]: [{ HostPort: hostPort }],
			},
			Binds: [`${volumeName}:${volumePathByType(instance.type)}`],
			NetworkMode: NETWORK_NAME,
		},
		NetworkingConfig: {
			EndpointsConfig: {
				[NETWORK_NAME]: {
					Aliases: [containerName],
				},
			},
		},
	});

	await container.start();

	return {
		containerId: container.id,
		containerName,
		image,
		hostPort,
		internalPort,
		status: 'starting',
		managed: true,
		startedAt: new Date().toISOString(),
	};
}

export async function startManagedDbContainer(dockerMeta) {
	const container = docker.getContainer(dockerMeta.containerId);
	await container.start();
	return {
		...dockerMeta,
		status: 'starting',
		startedAt: new Date().toISOString(),
	};
}

export async function stopManagedDbContainer(dockerMeta) {
	const container = docker.getContainer(dockerMeta.containerId);
	try {
		await container.stop();
	} catch {
		// already stopped
	}
	return { ...dockerMeta, status: 'stopped' };
}

export async function inspectManagedDbContainer(dockerMeta) {
	if (!dockerMeta?.containerId) {
		return { ...dockerMeta, status: 'unknown' };
	}

	try {
		const container = docker.getContainer(dockerMeta.containerId);
		const info = await container.inspect();
		const running = Boolean(info?.State?.Running);

		if (!running) {
			return { ...dockerMeta, status: 'stopped' };
		}

		// If container was just started and is in "starting" status, keep it until enough time has passed
		const currentStatus = dockerMeta.status;
		const startedAt = dockerMeta.startedAt
			? new Date(dockerMeta.startedAt).getTime()
			: 0;
		const timeSinceStart = Date.now() - startedAt;
		const minStartupTime = 2000; // Minimum 2 seconds before considering "running"

		if (currentStatus === 'starting' && timeSinceStart < minStartupTime) {
			return { ...dockerMeta, status: 'starting' };
		}

		return { ...dockerMeta, status: 'running' };
	} catch {
		return {
			...dockerMeta,
			status: 'missing',
		};
	}
}

function toMiB(bytes) {
	const value = Number(bytes || 0) / 1024 / 1024;
	return Number(value.toFixed(2));
}

function toCpuPercent(stats) {
	const cpuDelta =
		Number(stats?.cpu_stats?.cpu_usage?.total_usage || 0) -
		Number(stats?.precpu_stats?.cpu_usage?.total_usage || 0);
	const systemDelta =
		Number(stats?.cpu_stats?.system_cpu_usage || 0) -
		Number(stats?.precpu_stats?.system_cpu_usage || 0);
	const onlineCpus =
		Number(stats?.cpu_stats?.online_cpus || 0) ||
		(stats?.cpu_stats?.cpu_usage?.percpu_usage || []).length ||
		1;

	if (cpuDelta <= 0 || systemDelta <= 0) {
		return 0;
	}

	return Number(((cpuDelta / systemDelta) * onlineCpus * 100).toFixed(2));
}

export async function getManagedDbContainerDetails(dockerMeta) {
	if (!dockerMeta?.containerId) {
		throw new Error('Container metadata is missing.');
	}

	const container = docker.getContainer(dockerMeta.containerId);
	const inspect = await container.inspect();

	let stats = null;
	try {
		stats = await container.stats({ stream: false });
	} catch {
		stats = null;
	}

	const memoryUsage = Number(stats?.memory_stats?.usage || 0);
	const memoryLimit = Number(stats?.memory_stats?.limit || 0);

	return {
		containerId: inspect?.Id,
		name: String(inspect?.Name || '').replace(/^\//, ''),
		image: inspect?.Config?.Image || '',
		state: inspect?.State?.Status || 'unknown',
		createdAt: inspect?.Created || null,
		hostname: inspect?.Config?.Hostname || '',
		env: inspect?.Config?.Env || [],
		command: inspect?.Config?.Cmd || [],
		restartPolicy: inspect?.HostConfig?.RestartPolicy?.Name || 'no',
		mounts: (inspect?.Mounts || []).map((mount) => ({
			type: mount.Type,
			source: mount.Source,
			destination: mount.Destination,
		})),
		ports: inspect?.NetworkSettings?.Ports || {},
		networks: inspect?.NetworkSettings?.Networks || {},
		resources: {
			cpuPercent: stats ? toCpuPercent(stats) : 0,
			memoryUsageMiB: toMiB(memoryUsage),
			memoryLimitMiB: toMiB(memoryLimit),
			memoryPercent:
				memoryLimit > 0
					? Number(((memoryUsage / memoryLimit) * 100).toFixed(2))
					: 0,
		},
	};
}

export async function removeManagedDbContainer(dockerMeta) {
	const container = docker.getContainer(dockerMeta.containerId);
	try {
		await container.stop({ t: 5 });
	} catch {
		// ignore
	}
	await container.remove({ force: true, v: true });
}

function parseDockerMultiplexedBuffer(buffer) {
	if (!Buffer.isBuffer(buffer)) {
		return String(buffer || '');
	}

	let offset = 0;
	let output = '';
	while (offset + 8 <= buffer.length) {
		const payloadSize = buffer.readUInt32BE(offset + 4);
		const payloadStart = offset + 8;
		const payloadEnd = payloadStart + payloadSize;
		if (payloadEnd > buffer.length) {
			break;
		}
		output += buffer.slice(payloadStart, payloadEnd).toString('utf8');
		offset = payloadEnd;
	}

	if (!output) {
		return buffer.toString('utf8');
	}

	return output;
}

function collectStreamText(stream) {
	return new Promise((resolve, reject) => {
		let out = '';
		stream.on('data', (chunk) => {
			out += chunk.toString('utf8');
		});
		stream.on('error', reject);
		stream.on('end', () => resolve(out));
		stream.on('close', () => resolve(out));
	});
}

function getShellSession(sessionId) {
	const session = shellSessions.get(sessionId);
	if (!session) {
		throw new Error('Shell session not found.');
	}
	return session;
}

function buildDbCliCommand(instance) {
	const type = String(instance?.type || '').toLowerCase();
	if (type === 'postgres') {
		const user = instance.user || 'postgres';
		const database = instance.database || user;
		const password = instance.password || '';
		return [
			'sh',
			'-lc',
			`export PGPASSWORD=${JSON.stringify(password)}; exec psql -h 127.0.0.1 -U ${JSON.stringify(user)} -d ${JSON.stringify(database)} --no-psqlrc`,
		];
	}

	if (type === 'mongodb') {
		const user = instance.user || '';
		const password = instance.password || '';
		const database = instance.database || 'admin';
		const authSource = user ? 'authSource=admin' : '';
		const uri = user
			? `mongodb://${encodeURIComponent(user)}:${encodeURIComponent(password)}@127.0.0.1:27017/${encodeURIComponent(database)}${authSource ? `?${authSource}` : ''}`
			: `mongodb://127.0.0.1:27017/${encodeURIComponent(database)}`;
		return ['sh', '-lc', `exec mongosh ${JSON.stringify(uri)} --quiet`];
	}

	const database = instance.database || '';
	const user = instance.user || 'root';
	const password =
		instance.user && instance.password
			? instance.password
			: instance.rootPassword || instance.password || 'rootpass';
	const databaseArg = database ? ` ${JSON.stringify(database)}` : '';
	return [
		'sh',
		'-lc',
		`exec mariadb --protocol=TCP -h127.0.0.1 -u ${JSON.stringify(user)} --password=${JSON.stringify(password)} --prompt='mariadb> '${databaseArg}`,
	];
}

export async function getManagedDbContainerLogs(
	dockerMeta,
	{ tail = 300 } = {},
) {
	if (!dockerMeta?.containerId) {
		throw new Error('Container metadata is missing.');
	}

	const container = docker.getContainer(dockerMeta.containerId);
	const raw = await container.logs({
		stdout: true,
		stderr: true,
		timestamps: true,
		tail: Number(tail) || 300,
		follow: false,
	});

	return parseDockerMultiplexedBuffer(raw);
}

export async function execManagedDbContainerCommand(dockerMeta, command) {
	if (!dockerMeta?.containerId) {
		throw new Error('Container metadata is missing.');
	}

	const trimmed = String(command || '').trim();
	if (!trimmed) {
		throw new Error('Command is required.');
	}

	const container = docker.getContainer(dockerMeta.containerId);
	const exec = await container.exec({
		AttachStdout: true,
		AttachStderr: true,
		Tty: true,
		User: 'root',
		Cmd: ['sh', '-lc', trimmed],
	});

	const stream = await exec.start({ hijack: false, stdin: false });
	const output = await collectStreamText(stream);
	const inspect = await exec.inspect();

	return {
		output,
		exitCode: Number(inspect?.ExitCode ?? 0),
	};
}

export async function createManagedDbShellSession(instance) {
	if (!instance?.docker?.containerId) {
		throw new Error('Container metadata is missing.');
	}

	const container = docker.getContainer(instance.docker.containerId);
	const exec = await container.exec({
		AttachStdin: true,
		AttachStdout: true,
		AttachStderr: true,
		Tty: true,
		User: 'root',
		Cmd: buildDbCliCommand(instance),
	});

	const stream = await exec.start({ hijack: true, stdin: true });
	const sessionId = randomUUID();
	const session = {
		sessionId,
		containerId: instance.docker.containerId,
		stream,
		output: '',
		closed: false,
	};

	stream.on('data', (chunk) => {
		session.output += chunk.toString('utf8');
	});
	stream.on('error', () => {
		session.closed = true;
	});
	stream.on('end', () => {
		session.closed = true;
	});
	stream.on('close', () => {
		session.closed = true;
	});

	shellSessions.set(sessionId, session);

	return {
		sessionId,
		cursor: 0,
	};
}

export function readManagedDbShellSessionOutput(sessionId, since = 0) {
	const session = getShellSession(sessionId);
	const cursor = Math.max(Number(since) || 0, 0);
	return {
		output: session.output.slice(cursor),
		cursor: session.output.length,
		closed: session.closed,
	};
}

export function writeManagedDbShellSessionInput(sessionId, input) {
	const session = getShellSession(sessionId);
	if (session.closed) {
		throw new Error('Shell session is closed.');
	}

	session.stream.write(String(input));
	return { ok: true };
}

export function closeManagedDbShellSession(sessionId) {
	const session = getShellSession(sessionId);
	session.closed = true;
	try {
		session.stream.end();
	} catch {
		// ignore
	}
	try {
		session.stream.destroy();
	} catch {
		// ignore
	}
	shellSessions.delete(sessionId);
	return { ok: true };
}
