import readline from 'readline';

const API_BASE = process.env.DBM_API_URL || 'http://localhost:8000/api';

let authToken = null;

const demoInstances = [
	{
		name: 'demo-mariadb',
		type: 'mariadb',
		hostPort: '3306',
		user: 'demo',
		password: 'demo',
		database: 'demoapp',
	},
	{
		name: 'demo-mysql',
		type: 'mysql',
		hostPort: '3307',
		user: 'demo',
		password: 'demo',
		database: 'demoapp',
	},
	{
		name: 'demo-postgres',
		type: 'postgres',
		hostPort: '5432',
		user: 'demo',
		password: 'demo',
		database: 'demoapp',
	},
	{
		name: 'demo-mongo',
		type: 'mongodb',
		hostPort: '27017',
		user: 'demo',
		password: 'demo',
		database: 'demoapp',
	},
	{
		name: 'demo-influx',
		type: 'influxdb',
		hostPort: '8086',
		user: 'demo-org',
		password: 'demo-token',
		database: 'demo-bucket',
	},
	{
		name: 'demo-prometheus',
		type: 'prometheus',
		hostPort: '9090',
		user: '',
		password: '',
		database: 'prometheus',
	},
];

async function sleep(ms) {
	await new Promise((resolve) => setTimeout(resolve, ms));
}

function promptPassword(prompt = 'Enter password: ') {
	const rl = readline.createInterface({
		input: process.stdin,
		output: process.stdout,
	});

	return new Promise((resolve) => {
		rl.question(prompt, (answer) => {
			rl.close();
			resolve(answer);
		});
	});
}

async function apiRequest(path, options = {}) {
	const headers = {
		'Content-Type': 'application/json',
		...(options.headers || {}),
	};

	if (authToken) {
		headers.Authorization = `Bearer ${authToken}`;
	}

	const timeoutMs = Number(options.timeoutMs || 30000);
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);

	const fetchOptions = { ...options };
	delete fetchOptions.timeoutMs;

	let response;
	try {
		response = await fetch(`${API_BASE}${path}`, {
			headers,
			signal: controller.signal,
			...fetchOptions,
		});
	} catch (error) {
		if (error?.name === 'AbortError') {
			throw new Error(
				`${options.method || 'GET'} ${path} timed out after ${timeoutMs}ms`,
			);
		}
		throw error;
	} finally {
		clearTimeout(timer);
	}

	if (!response.ok) {
		const body = await response.json().catch(() => ({}));
		const message =
			body.error ||
			(Array.isArray(body.errors) ? body.errors.join(' ') : 'API error');
		throw new Error(`${options.method || 'GET'} ${path} failed: ${message}`);
	}

	if (response.status === 204) return null;
	return response.json();
}

async function getInstances() {
	const out = await apiRequest('/instances');
	return Array.isArray(out) ? out : [];
}

async function ensureInstance(def) {
	const instances = await getInstances();
	const existing = instances.find((item) => item.name === def.name);
	if (existing) {
		if (existing?.docker?.status !== 'running') {
			console.log(
				`  -> Found existing instance ${def.name} (status: ${existing?.docker?.status || 'unknown'}), sending start ...`,
			);
			await apiRequest(`/instances/${existing.id}/start`, {
				method: 'POST',
				timeoutMs: 60000,
			}).catch(() => null);
		}
		return existing;
	}

	console.log(
		`  -> Creating ${def.name}. First image pull can take a while for ${def.type} ...`,
	);
	await apiRequest('/instances', {
		method: 'POST',
		body: JSON.stringify({ ...def, dockerManaged: true }),
		timeoutMs: 600000,
	});

	const updated = await getInstances();
	const created = updated.find((item) => item.name === def.name);
	if (!created) {
		throw new Error(`Instance ${def.name} was not created.`);
	}
	return created;
}

async function waitUntilRunning(instanceId, timeoutMs = 180000) {
	const start = Date.now();
	let tries = 0;
	while (Date.now() - start < timeoutMs) {
		tries += 1;
		const instances = await getInstances();
		const instance = instances.find((item) => item.id === instanceId);
		if (instance?.docker?.status === 'running') {
			return instance;
		}
		if (tries % 5 === 0) {
			const elapsed = Math.round((Date.now() - start) / 1000);
			console.log(
				`  -> waiting for running state (${elapsed}s, current=${instance?.docker?.status || 'unknown'})`,
			);
		}
		await sleep(2000);
	}
	throw new Error(`Instance ${instanceId} did not become running in time.`);
}

async function waitUntilReady(instanceId, timeoutMs = 180000) {
	const start = Date.now();
	let tries = 0;
	while (Date.now() - start < timeoutMs) {
		tries += 1;
		try {
			await apiRequest(`/instances/${instanceId}/test`, {
				method: 'POST',
				timeoutMs: 10000,
			});
			return;
		} catch {
			if (tries % 5 === 0) {
				const elapsed = Math.round((Date.now() - start) / 1000);
				console.log(`  -> waiting for DB readiness (${elapsed}s)`);
			}
			await sleep(2000);
		}
	}
	throw new Error(`Instance ${instanceId} did not become ready in time.`);
}

async function runSql(instanceId, sql) {
	await apiRequest(`/explorer/${instanceId}/query`, {
		method: 'POST',
		body: JSON.stringify({ query: sql, params: [] }),
	});
}

async function runQuery(instanceId, query, params = []) {
	return apiRequest(`/explorer/${instanceId}/query`, {
		method: 'POST',
		body: JSON.stringify({ query, params }),
	});
}

async function runContainerCommand(instanceId, command) {
	return apiRequest(`/instances/${instanceId}/shell`, {
		method: 'POST',
		body: JSON.stringify({ command }),
	});
}

async function seedMariaDb(instance) {
	await runSql(
		instance.id,
		'CREATE TABLE IF NOT EXISTS customers (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100) NOT NULL, city VARCHAR(100) NOT NULL)',
	);
	await runSql(
		instance.id,
		'CREATE TABLE IF NOT EXISTS orders (id INT AUTO_INCREMENT PRIMARY KEY, customer_id INT NOT NULL, total DECIMAL(10,2) NOT NULL, status VARCHAR(40) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)',
	);
	await runSql(instance.id, 'DELETE FROM orders');
	await runSql(instance.id, 'DELETE FROM customers');
	await runSql(
		instance.id,
		"INSERT INTO customers (name, city) VALUES ('Alice', 'Berlin'), ('Bob', 'Hamburg'), ('Carol', 'Munich')",
	);
	await runSql(
		instance.id,
		"INSERT INTO orders (customer_id, total, status) VALUES (1, 49.99, 'paid'), (2, 19.50, 'pending'), (3, 120.00, 'paid')",
	);
}

async function seedPostgres(instance) {
	await runSql(
		instance.id,
		'CREATE TABLE IF NOT EXISTS customers (id SERIAL PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL)',
	);
	await runSql(
		instance.id,
		'CREATE TABLE IF NOT EXISTS orders (id SERIAL PRIMARY KEY, customer_id INT NOT NULL, total NUMERIC(10,2) NOT NULL, status TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW())',
	);
	await runSql(
		instance.id,
		'TRUNCATE TABLE orders, customers RESTART IDENTITY',
	);
	await runSql(
		instance.id,
		"INSERT INTO customers (name, city) VALUES ('Alice', 'Berlin'), ('Bob', 'Hamburg'), ('Carol', 'Munich')",
	);
	await runSql(
		instance.id,
		"INSERT INTO orders (customer_id, total, status) VALUES (1, 49.99, 'paid'), (2, 19.50, 'pending'), (3, 120.00, 'paid')",
	);
}

async function seedMySql(instance) {
	await runSql(
		instance.id,
		'CREATE TABLE IF NOT EXISTS customers (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100) NOT NULL, city VARCHAR(100) NOT NULL)',
	);
	await runSql(
		instance.id,
		'CREATE TABLE IF NOT EXISTS orders (id INT AUTO_INCREMENT PRIMARY KEY, customer_id INT NOT NULL, total DECIMAL(10,2) NOT NULL, status VARCHAR(40) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)',
	);
	await runSql(instance.id, 'DELETE FROM orders');
	await runSql(instance.id, 'DELETE FROM customers');
	await runSql(
		instance.id,
		"INSERT INTO customers (name, city) VALUES ('Alice', 'Berlin'), ('Bob', 'Hamburg'), ('Carol', 'Munich')",
	);
	await runSql(
		instance.id,
		"INSERT INTO orders (customer_id, total, status) VALUES (1, 49.99, 'paid'), (2, 19.50, 'pending'), (3, 120.00, 'paid')",
	);
}

async function seedMongo(instance) {
	await apiRequest(`/explorer/${instance.id}/tables`, {
		method: 'POST',
		body: JSON.stringify({
			database: instance.database || 'demoapp',
			name: 'customers',
		}),
	}).catch(() => null);

	await apiRequest(`/explorer/${instance.id}/tables`, {
		method: 'POST',
		body: JSON.stringify({
			database: instance.database || 'demoapp',
			name: 'orders',
		}),
	}).catch(() => null);

	await apiRequest(`/explorer/${instance.id}/query`, {
		method: 'POST',
		body: JSON.stringify({
			query: JSON.stringify({
				collection: 'customers',
				action: 'delete',
				filter: {},
			}),
			params: [],
		}),
	});

	await apiRequest(`/explorer/${instance.id}/query`, {
		method: 'POST',
		body: JSON.stringify({
			query: JSON.stringify({
				collection: 'orders',
				action: 'delete',
				filter: {},
			}),
			params: [],
		}),
	});

	const customers = [
		{ name: 'Alice', city: 'Berlin' },
		{ name: 'Bob', city: 'Hamburg' },
		{ name: 'Carol', city: 'Munich' },
	];

	const orders = [
		{ customerName: 'Alice', total: 49.99, status: 'paid' },
		{ customerName: 'Bob', total: 19.5, status: 'pending' },
		{ customerName: 'Carol', total: 120.0, status: 'paid' },
	];

	for (const doc of customers) {
		await apiRequest(`/explorer/${instance.id}/query`, {
			method: 'POST',
			body: JSON.stringify({
				query: JSON.stringify({
					collection: 'customers',
					action: 'insert',
					document: doc,
				}),
				params: [],
			}),
		});
	}

	for (const doc of orders) {
		await apiRequest(`/explorer/${instance.id}/query`, {
			method: 'POST',
			body: JSON.stringify({
				query: JSON.stringify({
					collection: 'orders',
					action: 'insert',
					document: doc,
				}),
				params: [],
			}),
		});
	}
}

async function seedInflux(instance) {
	const org = instance.user || 'demo-org';
	const bucket = instance.database || 'demo-bucket';
	const token = instance.password || 'demo-token';
	const ts = Math.floor(Date.now() / 1000);

	const rows = [
		`customers,city=Berlin,name=Alice orders=2i,total=49.99 ${ts}`,
		`customers,city=Hamburg,name=Bob orders=1i,total=19.50 ${ts + 1}`,
		`customers,city=Munich,name=Carol orders=4i,total=120.00 ${ts + 2}`,
		`orders,status=paid,customer=Alice total=49.99 ${ts}`,
		`orders,status=pending,customer=Bob total=19.50 ${ts + 1}`,
		`orders,status=paid,customer=Carol total=120.00 ${ts + 2}`,
	];

	const writeCommand = [
		'influx write',
		'--host',
		JSON.stringify('http://127.0.0.1:8086'),
		'--org',
		JSON.stringify(org),
		'--bucket',
		JSON.stringify(bucket),
		'--token',
		JSON.stringify(token),
		'--precision',
		's',
		...rows.map((row) => JSON.stringify(row)),
	].join(' ');

	await runContainerCommand(instance.id, writeCommand);

	await runQuery(
		instance.id,
		`from(bucket: \"${bucket}\") |> range(start: -30d) |> limit(n: 10)`,
	);
}

async function seedPrometheus(instance) {
	await runQuery(instance.id, 'up');
	await runQuery(instance.id, 'prometheus_build_info');
}

const seedersByType = {
	mariadb: {
		label: 'MariaDB',
		seed: seedMariaDb,
	},
	mysql: {
		label: 'MySQL',
		seed: seedMySql,
	},
	postgres: {
		label: 'PostgreSQL',
		seed: seedPostgres,
	},
	mongodb: {
		label: 'MongoDB',
		seed: seedMongo,
	},
	influxdb: {
		label: 'InfluxDB',
		seed: seedInflux,
	},
	prometheus: {
		label: 'Prometheus',
		seed: seedPrometheus,
	},
};

async function main() {
	console.log(`Using API: ${API_BASE}\n`);

	// Prompt for password
	try {
		const password = await promptPassword('Enter app password: ');

		console.log('Authenticating...');
		const authResult = await apiRequest('/auth/login', {
			method: 'POST',
			body: JSON.stringify({ password }),
		});

		authToken = authResult.token;
		console.log('✓ Authentication successful\n');
	} catch (error) {
		console.error('✗ Authentication failed:', error.message);
		process.exit(1);
	}

	for (const def of demoInstances) {
		console.log(`Ensuring instance ${def.name} (${def.type}) ...`);
		const instance = await ensureInstance(def);
		const running = await waitUntilRunning(instance.id);
		await waitUntilReady(instance.id);

		const seeder = seedersByType[running.type];
		if (!seeder) {
			console.log(`Skipping unsupported seed type ${running.type}`);
			continue;
		}

		console.log(`Seeding ${seeder.label} data for ${running.name} ...`);
		await seeder.seed(running);
	}

	console.log('Demo data seeding completed.');
}

main().catch((error) => {
	console.error(error.message || error);
	process.exit(1);
});
