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
	if (type === 'mysql') return 'mysql:8.4';
	if (type === 'postgres') return 'postgres:16-alpine';
	if (type === 'mongodb') return 'mongo:7';
	if (type === 'influxdb') return 'influxdb:2.7';
	if (type === 'prometheus') return 'prom/prometheus:v2.54.1';
	throw new Error('Unsupported DB type for Docker containers.');
}

function internalPortByType(type) {
	if (type === 'mariadb') return 3306;
	if (type === 'mysql') return 3306;
	if (type === 'postgres') return 5432;
	if (type === 'mongodb') return 27017;
	if (type === 'influxdb') return 8086;
	if (type === 'prometheus') return 9090;
	throw new Error('Unsupported DB type.');
}

function volumePathByType(type) {
	if (type === 'mariadb') return '/var/lib/mysql';
	if (type === 'mysql') return '/var/lib/mysql';
	if (type === 'postgres') return '/var/lib/postgresql/data';
	if (type === 'mongodb') return '/data/db';
	if (type === 'influxdb') return '/var/lib/influxdb2';
	if (type === 'prometheus') return '/prometheus';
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
	function isValidInfluxInitPassword(value) {
		const len = String(value || '').length;
		return len >= 8 && len <= 72;
	}

	function ensureValidInfluxInitPassword(instancePassword, rootPassword) {
		if (isValidInfluxInitPassword(instancePassword)) {
			return String(instancePassword);
		}
		if (isValidInfluxInitPassword(rootPassword)) {
			return String(rootPassword);
		}
		return randomUUID().replace(/-/g, '').slice(0, 24);
	}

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

	if (instance.type === 'mysql') {
		const rootPassword =
			instance.rootPassword || instance.password || 'rootpass';
		return [
			`MYSQL_ROOT_PASSWORD=${rootPassword}`,
			`MYSQL_DATABASE=${instance.database}`,
			`MYSQL_USER=${instance.user}`,
			`MYSQL_PASSWORD=${instance.password || ''}`,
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

	if (instance.type === 'influxdb') {
		const adminPassword = ensureValidInfluxInitPassword(
			instance.password,
			instance.rootPassword,
		);
		return [
			'DOCKER_INFLUXDB_INIT_MODE=setup',
			`DOCKER_INFLUXDB_INIT_USERNAME=admin`,
			`DOCKER_INFLUXDB_INIT_PASSWORD=${adminPassword}`,
			`DOCKER_INFLUXDB_INIT_ORG=${instance.user || 'main'}`,
			`DOCKER_INFLUXDB_INIT_BUCKET=${instance.database || 'primary'}`,
			`DOCKER_INFLUXDB_INIT_ADMIN_TOKEN=${instance.password || adminPassword}`,
		];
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

export async function restartManagedDbContainer(dockerMeta) {
	const container = docker.getContainer(dockerMeta.containerId);
	await container.restart({ t: 5 });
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
	let managedVolumeNames = [];
	try {
		const inspect = await container.inspect();
		managedVolumeNames = (inspect?.Mounts || [])
			.filter((mount) => mount?.Type === 'volume' && mount?.Name)
			.map((mount) => String(mount.Name))
			.filter((name) => name.startsWith('dbm-'));
	} catch {
		managedVolumeNames = [];
	}
	try {
		await container.stop({ t: 5 });
	} catch {
		// ignore
	}
	await container.remove({ force: true, v: true });

	for (const volumeName of managedVolumeNames) {
		try {
			await docker.getVolume(volumeName).remove({ force: true });
		} catch {
			// ignore missing or already-removed volumes
		}
	}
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

function collectStreamText(stream, { tty = true } = {}) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		stream.on('data', (chunk) => {
			chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
		});
		stream.on('error', reject);
		const finish = () => {
			const buffer = Buffer.concat(chunks);
			resolve(
				tty ? buffer.toString('utf8') : parseDockerMultiplexedBuffer(buffer),
			);
		};
		stream.on('end', finish);
		stream.on('close', finish);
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

	if (type === 'mysql') {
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
			`exec mysql --protocol=TCP -h127.0.0.1 -u ${JSON.stringify(user)} --password=${JSON.stringify(password)}${databaseArg}`,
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

	if (type === 'influxdb') {
		return ['sh', '-lc', 'exec sh -i'];
	}

	if (type === 'prometheus') {
		return ['sh', '-lc', 'exec sh -i'];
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
		Tty: false,
		User: 'root',
		Cmd: ['sh', '-lc', trimmed],
	});

	const stream = await exec.start({ hijack: false, stdin: false });
	const output = await collectStreamText(stream, { tty: false });
	const inspect = await exec.inspect();

	return {
		output,
		exitCode: Number(inspect?.ExitCode ?? 0),
	};
}

function configFileCandidatesByType(type) {
	if (type === 'mariadb') {
		return [
			'/etc/mysql/mariadb.conf.d/50-server.cnf',
			'/etc/mysql/my.cnf',
			'/etc/my.cnf',
		];
	}
	if (type === 'mysql') {
		return ['/etc/mysql/my.cnf', '/etc/my.cnf'];
	}
	if (type === 'postgres') {
		return [
			'/var/lib/postgresql/data/postgresql.conf',
			'/usr/local/share/postgresql/postgresql.conf.sample',
		];
	}
	if (type === 'mongodb') {
		return ['/etc/mongod.conf', '/etc/mongo/mongod.conf'];
	}
	if (type === 'influxdb') {
		return ['/etc/influxdb2/config.yml'];
	}
	if (type === 'prometheus') {
		return ['/etc/prometheus/prometheus.yml'];
	}
	return [];
}

function defaultConfigTemplateByType(type) {
	if (type === 'mariadb' || type === 'mysql') {
		return `[mysqld]
bind-address=0.0.0.0
max_connections=151
`;
	}

	if (type === 'postgres') {
		return `# PostgreSQL Configuration
max_connections = 100
shared_buffers = '128MB'
`;
	}

	if (type === 'mongodb') {
		return `# MongoDB Configuration File
net:
  port: 27017
  bindIp: 0.0.0.0
storage:
  dbPath: /data/db
`;
	}

	if (type === 'influxdb') {
		return `http-bind-address: ":8086"
log-level: "info"
`;
	}

	if (type === 'prometheus') {
		return `global:
  scrape_interval: 15s
  evaluation_interval: 15s

scrape_configs:
  - job_name: prometheus
    static_configs:
      - targets: ["localhost:9090"]
`;
	}

	return '';
}

function configOptionsByType(type) {
	if (type === 'mariadb') {
		return [
			{
				key: 'bind-address',
				label: 'Bind Address',
				type: 'string',
				description: 'Network bind address for incoming DB connections.',
			},
			{
				key: 'max_connections',
				label: 'Max Connections',
				type: 'number',
				description: 'Maximum concurrent client connections.',
			},
			{
				key: 'innodb_buffer_pool_size',
				label: 'InnoDB Buffer Pool Size',
				type: 'string',
				description: 'Main InnoDB memory buffer (example: 256M, 1G).',
			},
			{
				key: 'wait_timeout',
				label: 'Wait Timeout',
				type: 'number',
				description: 'Seconds before idle non-interactive connections close.',
			},
			{
				key: 'slow_query_log',
				label: 'Slow Query Log',
				type: 'boolean',
				description: 'Enable slow query logging.',
			},
			{
				key: 'long_query_time',
				label: 'Long Query Time',
				type: 'number',
				description: 'Threshold in seconds for slow queries.',
			},
		];
	}

	if (type === 'mysql') {
		return [
			{
				key: 'bind-address',
				label: 'Bind Address',
				type: 'string',
				description: 'Network bind address for incoming DB connections.',
			},
			{
				key: 'max_connections',
				label: 'Max Connections',
				type: 'number',
				description: 'Maximum concurrent client connections.',
			},
			{
				key: 'innodb_buffer_pool_size',
				label: 'InnoDB Buffer Pool Size',
				type: 'string',
				description: 'Main InnoDB memory buffer (example: 256M, 1G).',
			},
			{
				key: 'wait_timeout',
				label: 'Wait Timeout',
				type: 'number',
				description: 'Seconds before idle non-interactive connections close.',
			},
			{
				key: 'slow_query_log',
				label: 'Slow Query Log',
				type: 'boolean',
				description: 'Enable slow query logging.',
			},
			{
				key: 'long_query_time',
				label: 'Long Query Time',
				type: 'number',
				description: 'Threshold in seconds for slow queries.',
			},
		];
	}

	if (type === 'postgres') {
		return [
			{
				key: 'max_connections',
				label: 'Max Connections',
				type: 'number',
				description: 'Maximum concurrent server connections.',
			},
			{
				key: 'shared_buffers',
				label: 'Shared Buffers',
				type: 'string',
				description: 'Shared memory buffer size (example: 128MB).',
			},
			{
				key: 'work_mem',
				label: 'Work Mem',
				type: 'string',
				description: 'Memory per operation before using temp files.',
			},
			{
				key: 'maintenance_work_mem',
				label: 'Maintenance Work Mem',
				type: 'string',
				description: 'Memory for maintenance operations.',
			},
			{
				key: 'effective_cache_size',
				label: 'Effective Cache Size',
				type: 'string',
				description: 'Planner estimate of available OS cache.',
			},
			{
				key: 'log_min_duration_statement',
				label: 'Log Min Duration Statement',
				type: 'number',
				description: 'Log queries slower than N milliseconds.',
			},
		];
	}

	if (type === 'mongodb') {
		return [
			{
				key: 'net.bindIp',
				label: 'Bind IP',
				type: 'string',
				description: 'Comma-separated network interfaces.',
			},
			{
				key: 'net.port',
				label: 'Port',
				type: 'number',
				description: 'MongoDB server listen port.',
			},
			{
				key: 'storage.wiredTiger.engineConfig.cacheSizeGB',
				label: 'WiredTiger Cache Size (GB)',
				type: 'number',
				description: 'Maximum WiredTiger cache size in gigabytes.',
			},
			{
				key: 'systemLog.verbosity',
				label: 'Log Verbosity',
				type: 'number',
				description: 'Global log verbosity level.',
			},
			{
				key: 'operationProfiling.mode',
				label: 'Profiling Mode',
				type: 'string',
				description: 'off, slowOp, or all.',
			},
			{
				key: 'operationProfiling.slowOpThresholdMs',
				label: 'Slow Op Threshold (ms)',
				type: 'number',
				description: 'Operations slower than this are profiled/logged.',
			},
		];
	}

	if (type === 'influxdb') {
		return [
			{
				key: 'http-bind-address',
				label: 'HTTP Bind Address',
				type: 'string',
				description: 'HTTP listener bind address.',
			},
			{
				key: 'log-level',
				label: 'Log Level',
				type: 'string',
				description: 'Logging level (debug, info, warn, error).',
			},
			{
				key: 'tls-cert',
				label: 'TLS Certificate Path',
				type: 'string',
				description: 'Path to TLS certificate file (optional).',
			},
			{
				key: 'tls-key',
				label: 'TLS Key Path',
				type: 'string',
				description: 'Path to TLS private key file (optional).',
			},
			{
				key: 'pprof-disabled',
				label: 'Disable pprof',
				type: 'boolean',
				description: 'Disable profiling endpoints.',
			},
			{
				key: 'metrics-disabled',
				label: 'Disable Metrics',
				type: 'boolean',
				description: 'Disable internal metrics endpoint.',
			},
		];
	}

	if (type === 'prometheus') {
		return [
			{
				key: 'global.scrape_interval',
				label: 'Scrape Interval',
				type: 'string',
				description: 'Default scrape interval (example: 15s).',
			},
			{
				key: 'global.evaluation_interval',
				label: 'Evaluation Interval',
				type: 'string',
				description: 'Rule evaluation interval (example: 15s).',
			},
			{
				key: 'global.scrape_timeout',
				label: 'Scrape Timeout',
				type: 'string',
				description: 'Timeout for scrape requests (example: 10s).',
			},
			{
				key: 'query.timeout',
				label: 'Query Timeout',
				type: 'string',
				description: 'Maximum query duration (example: 2m).',
			},
			{
				key: 'storage.tsdb.retention.time',
				label: 'TSDB Retention Time',
				type: 'string',
				description: 'Data retention period (example: 15d).',
			},
			{
				key: 'storage.tsdb.retention.size',
				label: 'TSDB Retention Size',
				type: 'string',
				description: 'Data retention size (example: 2GB).',
			},
		];
	}

	return [];
}

function stripInlineComment(value) {
	const raw = String(value || '');
	const hashIndex = raw.indexOf('#');
	if (hashIndex === -1) {
		return raw.trim();
	}
	return raw.slice(0, hashIndex).trim();
}

function normalizeConfigValue(value, type) {
	if (value === undefined || value === null) {
		return '';
	}
	if (type === 'boolean') {
		const text = String(value).trim().toLowerCase();
		if (text === '1' || text === 'true' || text === 'on' || text === 'yes') {
			return 'true';
		}
		if (text === '0' || text === 'false' || text === 'off' || text === 'no') {
			return 'false';
		}
		return '';
	}
	return String(value).trim();
}

function parseIniValueByKey(content, key) {
	const regex = new RegExp(
		`^\\s*${key.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\s*=\\s*(.+?)\\s*$`,
		'gm',
	);
	let last = '';
	for (const match of String(content || '').matchAll(regex)) {
		last = stripInlineComment(match[1]);
	}
	return last;
}

function parsePostgresValueByKey(content, key) {
	const regex = new RegExp(
		`^\\s*${key.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\s*=\\s*(.+?)\\s*$`,
		'gm',
	);
	let last = '';
	for (const match of String(content || '').matchAll(regex)) {
		last = stripInlineComment(match[1]).replace(/^'(.*)'$/, '$1');
	}
	return last;
}

function parseYamlScalarByPath(content, path) {
	const pathParts = String(path || '')
		.split('.')
		.filter(Boolean);
	if (!pathParts.length) {
		return '';
	}

	const lines = String(content || '').split('\n');
	const stack = [];
	let value = '';

	for (const line of lines) {
		if (!line.trim() || line.trim().startsWith('#')) {
			continue;
		}

		const match = line.match(/^(\s*)([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
		if (!match) {
			continue;
		}

		const indent = match[1].length;
		const level = Math.floor(indent / 2);
		const key = match[2];
		const scalar = stripInlineComment(match[3]);

		stack.length = level;
		stack[level] = key;

		const candidatePath = stack.slice(0, level + 1).join('.');
		if (candidatePath === path && scalar) {
			value = scalar.replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
		}
	}

	return value;
}

function toIniLiteral(value, type) {
	if (type === 'boolean') {
		return String(value).toLowerCase() === 'true' ? 'ON' : 'OFF';
	}
	return String(value);
}

function toPostgresLiteral(value, type) {
	if (type === 'boolean') {
		return String(value).toLowerCase() === 'true' ? 'on' : 'off';
	}
	if (type === 'number') {
		return String(value);
	}
	return `'${String(value).replace(/'/g, "''")}'`;
}

function toYamlLiteral(value, type) {
	if (type === 'boolean') {
		return String(value).toLowerCase() === 'true' ? 'true' : 'false';
	}
	if (type === 'number') {
		return String(value);
	}
	return JSON.stringify(String(value));
}

function applyIniSettings(content, entries) {
	let out = String(content || '');
	for (const entry of entries) {
		const keyPattern = entry.key.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&');
		const regex = new RegExp(`^\\s*${keyPattern}\\s*=.*$`, 'gm');
		const line = `${entry.key}=${toIniLiteral(entry.value, entry.type)}`;
		if (regex.test(out)) {
			out = out.replace(regex, line);
		} else {
			out = `${out.trimEnd()}\n${line}\n`;
		}
	}
	return out;
}

function applyPostgresSettings(content, entries) {
	let out = String(content || '');
	for (const entry of entries) {
		const keyPattern = entry.key.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&');
		const regex = new RegExp(`^\\s*${keyPattern}\\s*=.*$`, 'gm');
		const line = `${entry.key} = ${toPostgresLiteral(entry.value, entry.type)}`;
		if (regex.test(out)) {
			out = out.replace(regex, line);
		} else {
			out = `${out.trimEnd()}\n${line}\n`;
		}
	}
	return out;
}

function applyYamlSettings(content, entries) {
	let out = String(content || '');
	for (const entry of entries) {
		const keyPath = entry.key;
		const valueLiteral = toYamlLiteral(entry.value, entry.type);
		const pathParts = keyPath.split('.').filter(Boolean);
		const lines = out.split('\n');
		const stack = [];
		let replaced = false;

		for (let i = 0; i < lines.length; i += 1) {
			const line = lines[i];
			if (!line.trim() || line.trim().startsWith('#')) {
				continue;
			}

			const match = line.match(/^(\s*)([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
			if (!match) {
				continue;
			}

			const indent = match[1].length;
			const level = Math.floor(indent / 2);
			const key = match[2];
			stack.length = level;
			stack[level] = key;

			const currentPath = stack.slice(0, level + 1).join('.');
			if (currentPath === keyPath) {
				lines[i] = `${' '.repeat(level * 2)}${key}: ${valueLiteral}`;
				replaced = true;
			}
		}

		if (!replaced) {
			const block = [];
			for (let i = 0; i < pathParts.length; i += 1) {
				const indent = ' '.repeat(i * 2);
				if (i === pathParts.length - 1) {
					block.push(`${indent}${pathParts[i]}: ${valueLiteral}`);
				} else {
					block.push(`${indent}${pathParts[i]}:`);
				}
			}
			lines.push('', ...block);
		}

		out = lines.join('\n');
	}
	return out;
}

function parseConfigValueByType(configType, content, key) {
	if (configType === 'ini') {
		return parseIniValueByKey(content, key);
	}
	if (configType === 'postgres') {
		return parsePostgresValueByKey(content, key);
	}
	if (configType === 'yaml') {
		return parseYamlScalarByPath(content, key);
	}
	return '';
}

function applyConfigValuesByType(configType, content, entries) {
	if (configType === 'ini') {
		return applyIniSettings(content, entries);
	}
	if (configType === 'postgres') {
		return applyPostgresSettings(content, entries);
	}
	if (configType === 'yaml') {
		return applyYamlSettings(content, entries);
	}
	throw new Error('Unsupported config type for settings update.');
}

function configSyntaxByDbType(type) {
	if (type === 'mariadb' || type === 'mysql') {
		return 'ini';
	}
	if (type === 'postgres') {
		return 'postgres';
	}
	if (type === 'mongodb' || type === 'influxdb' || type === 'prometheus') {
		return 'yaml';
	}
	throw new Error('Unsupported database type for config settings.');
}

async function resolveManagedDbConfigPath(dockerMeta, type) {
	const candidates = configFileCandidatesByType(
		String(type || '').toLowerCase(),
	);
	if (!candidates.length) {
		throw new Error('Unsupported database type for config management.');
	}

	const detectCommand = `${candidates
		.map(
			(filePath) =>
				`if [ -f ${JSON.stringify(filePath)} ]; then echo ${JSON.stringify(filePath)}; exit 0; fi`,
		)
		.join('; ')}; echo ""; exit 1`;
	const out = await execManagedDbContainerCommand(dockerMeta, detectCommand);
	if (out.exitCode !== 0) {
		throw new Error('No supported config file was found in the container.');
	}

	const lines = String(out.output || '')
		.trim()
		.split('\n');
	const resolvedPath = lines.length ? lines[lines.length - 1].trim() : '';
	if (!resolvedPath) {
		throw new Error('Could not resolve a config file path in the container.');
	}
	return resolvedPath;
}

async function tryReadConfigPath(dockerMeta, path) {
	const out = await execManagedDbContainerCommand(
		dockerMeta,
		`cat ${JSON.stringify(path)} 2>/dev/null`,
	);
	if (out.exitCode !== 0) {
		return null;
	}
	return {
		path,
		content: String(out.output || ''),
	};
}

async function writeConfigPath(dockerMeta, path, content) {
	const encoded = Buffer.from(String(content || ''), 'utf8').toString('base64');
	return execManagedDbContainerCommand(
		dockerMeta,
		`config_path=${JSON.stringify(path)}; mkdir -p "$(dirname "$config_path")"; printf %s ${JSON.stringify(encoded)} | base64 -d > "$config_path"`,
	);
}

export async function getManagedDbConfigFile(instance) {
	if (!instance?.docker?.containerId) {
		throw new Error('Container metadata is missing.');
	}

	const type = String(instance.type || '').toLowerCase();

	// For MongoDB, we create a default config if it doesn't exist
	if (type === 'mongodb') {
		const defaultPath = '/etc/mongod.conf';
		const defaultConfig = defaultConfigTemplateByType(type);

		// Try to read existing config
		const existing = await tryReadConfigPath(instance.docker, defaultPath);

		// If cat succeeded (exitCode 0), use the content; otherwise create/use default
		if (existing) {
			return existing;
		}

		// Try to create the default config file
		await writeConfigPath(instance.docker, defaultPath, defaultConfig);

		// Return the default config regardless (even if we couldn't write it)
		return {
			path: defaultPath,
			content: defaultConfig,
		};
	}

	const candidates = configFileCandidatesByType(type);
	if (!candidates.length) {
		throw new Error('Unsupported database type for config management.');
	}

	let preferredPath = candidates[0];
	try {
		preferredPath = await resolveManagedDbConfigPath(instance.docker, type);
	} catch {
		preferredPath = candidates[0];
	}

	const tried = new Set();
	const orderedCandidates = [preferredPath, ...candidates].filter((path) => {
		if (!path || tried.has(path)) {
			return false;
		}
		tried.add(path);
		return true;
	});

	for (const path of orderedCandidates) {
		const read = await tryReadConfigPath(instance.docker, path);
		if (read) {
			return read;
		}
	}

	const defaultConfig = defaultConfigTemplateByType(type);
	if (!defaultConfig) {
		throw new Error('Failed to read config file from container.');
	}

	await writeConfigPath(instance.docker, preferredPath, defaultConfig);
	return {
		path: preferredPath,
		content: defaultConfig,
	};
}

export async function getManagedDbConfigOptions(instance) {
	const type = String(instance?.type || '').toLowerCase();
	const syntax = configSyntaxByDbType(type);
	const defs = configOptionsByType(type);
	if (!defs.length) {
		throw new Error('No settings definition available for this DB type.');
	}

	const config = await getManagedDbConfigFile(instance);
	const options = defs.map((def) => ({
		...def,
		value: normalizeConfigValue(
			parseConfigValueByType(syntax, config.content, def.key),
			def.type,
		),
	}));

	return {
		path: config.path,
		type,
		syntax,
		options,
	};
}

export async function updateManagedDbConfigFile(instance, content) {
	if (!instance?.docker?.containerId) {
		throw new Error('Container metadata is missing.');
	}

	const type = String(instance.type || '').toLowerCase();
	const candidates = configFileCandidatesByType(type);
	if (!candidates.length) {
		throw new Error('Unsupported database type for config management.');
	}

	// For MongoDB, use the standard path
	let path = type === 'mongodb' ? '/etc/mongod.conf' : candidates[0];
	if (type !== 'mongodb') {
		try {
			path = await resolveManagedDbConfigPath(instance.docker, type);
		} catch {
			path = candidates[0];
		}
	}

	const writeOut = await writeConfigPath(instance.docker, path, content);
	if (writeOut.exitCode !== 0) {
		throw new Error('Failed to write config file in container.');
	}

	return { ok: true, path };
}

export async function updateManagedDbConfigOptions(instance, values = {}) {
	const type = String(instance?.type || '').toLowerCase();
	const syntax = configSyntaxByDbType(type);
	const defs = configOptionsByType(type);
	if (!defs.length) {
		throw new Error('No settings definition available for this DB type.');
	}

	const config = await getManagedDbConfigFile(instance);
	const allowed = new Map(defs.map((def) => [def.key, def]));
	const entries = [];

	for (const [key, rawValue] of Object.entries(values || {})) {
		const def = allowed.get(key);
		if (!def) {
			continue;
		}
		const normalized = normalizeConfigValue(rawValue, def.type);
		if (!normalized) {
			continue;
		}
		entries.push({
			key,
			type: def.type,
			value: normalized,
		});
	}

	if (!entries.length) {
		return {
			ok: true,
			path: config.path,
			content: config.content,
			updatedKeys: [],
		};
	}

	const nextContent = applyConfigValuesByType(syntax, config.content, entries);
	await updateManagedDbConfigFile(instance, nextContent);

	return {
		ok: true,
		path: config.path,
		content: nextContent,
		updatedKeys: entries.map((entry) => entry.key),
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
