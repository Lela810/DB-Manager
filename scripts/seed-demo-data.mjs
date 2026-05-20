const API_BASE = process.env.DBM_API_URL || 'http://localhost:8000/api';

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
];

async function sleep(ms) {
	await new Promise((resolve) => setTimeout(resolve, ms));
}

async function apiRequest(path, options = {}) {
	const response = await fetch(`${API_BASE}${path}`, {
		headers: {
			'Content-Type': 'application/json',
			...(options.headers || {}),
		},
		...options,
	});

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
		return existing;
	}

	await apiRequest('/instances', {
		method: 'POST',
		body: JSON.stringify({ ...def, dockerManaged: true }),
	});

	const updated = await getInstances();
	const created = updated.find((item) => item.name === def.name);
	if (!created) {
		throw new Error(`Instance ${def.name} was not created.`);
	}
	return created;
}

async function waitUntilRunning(instanceId, timeoutMs = 120000) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		const instances = await getInstances();
		const instance = instances.find((item) => item.id === instanceId);
		if (instance?.docker?.status === 'running') {
			return instance;
		}
		await sleep(2000);
	}
	throw new Error(`Instance ${instanceId} did not become running in time.`);
}

async function runSql(instanceId, sql) {
	await apiRequest(`/explorer/${instanceId}/query`, {
		method: 'POST',
		body: JSON.stringify({ query: sql, params: [] }),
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

async function main() {
	console.log(`Using API: ${API_BASE}`);

	for (const def of demoInstances) {
		console.log(`Ensuring instance ${def.name} (${def.type}) ...`);
		const instance = await ensureInstance(def);
		const running = await waitUntilRunning(instance.id);

		if (running.type === 'mariadb') {
			console.log(`Seeding MariaDB data for ${running.name} ...`);
			await seedMariaDb(running);
		} else if (running.type === 'postgres') {
			console.log(`Seeding PostgreSQL data for ${running.name} ...`);
			await seedPostgres(running);
		} else if (running.type === 'mongodb') {
			console.log(`Seeding MongoDB data for ${running.name} ...`);
			await seedMongo(running);
		}
	}

	console.log('Demo data seeding completed.');
}

main().catch((error) => {
	console.error(error.message || error);
	process.exit(1);
});
