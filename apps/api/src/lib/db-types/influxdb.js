import { withInstanceConnection } from '../connectors.js';
import {
	execManagedDbContainerCommand,
	restartManagedDbContainer,
} from '../dockerManager.js';
import { getInstances, saveInstances } from '../store.js';

function toCsvRows(csvText) {
	const lines = String(csvText || '')
		.split('\n')
		.map((line) => line.trimEnd())
		.filter((line) => line && !line.startsWith('#'));
	if (!lines.length) {
		return [];
	}

	const header = parseCsvLine(lines[0]);
	return lines.slice(1).map((line) => {
		const values = parseCsvLine(line);
		const row = {};
		for (let index = 0; index < header.length; index += 1) {
			row[header[index]] = values[index] ?? '';
		}
		return row;
	});
}

function parseCsvLine(line) {
	const out = [];
	let current = '';
	let inQuotes = false;

	for (let i = 0; i < line.length; i += 1) {
		const char = line[i];
		const next = line[i + 1];
		if (char === '"') {
			if (inQuotes && next === '"') {
				current += '"';
				i += 1;
				continue;
			}
			inQuotes = !inQuotes;
			continue;
		}
		if (char === ',' && !inQuotes) {
			out.push(current);
			current = '';
			continue;
		}
		current += char;
	}
	out.push(current);
	return out;
}

function buildInfluxHeaders(token) {
	const trimmedToken = String(token || '').trim();
	return trimmedToken ? { Authorization: `Token ${trimmedToken}` } : {};
}

function extractRecoveryToken(output) {
	const lines = String(output || '')
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean);
	for (const line of lines) {
		const match = line.match(/\s([A-Za-z0-9_+=\/-]{40,})\s+\[/);
		if (match) {
			return match[1];
		}
	}
	return '';
}

async function waitForInfluxReady(baseUrl, headers) {
	for (let attempt = 0; attempt < 20; attempt += 1) {
		try {
			const response = await fetch(`${baseUrl}/health`, { headers });
			if (response.ok) {
				return;
			}
		} catch {
			// retry while container comes back up
		}
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
	throw new Error('InfluxDB did not become ready after credential recovery.');
}

async function persistRecoveredToken(instance, token, dockerMeta) {
	instance.password = token;
	if (dockerMeta) {
		instance.docker = dockerMeta;
	}
	instance.updatedAt = new Date().toISOString();

	const instances = await getInstances();
	const index = instances.findIndex((item) => item.id === instance.id);
	if (index !== -1) {
		instances[index] = {
			...instances[index],
			password: token,
			docker: dockerMeta || instances[index].docker,
			updatedAt: instance.updatedAt,
		};
		await saveInstances(instances);
	}
}

async function recoverManagedInfluxAccess(instance, baseUrl, preferredOrg) {
	if (!instance?.dockerManaged || !instance?.docker?.containerId) {
		return null;
	}

	const org = String(preferredOrg || instance.user || '').trim();
	if (!org) {
		return null;
	}

	const recovery = await execManagedDbContainerCommand(
		instance.docker,
		`influxd recovery auth create-operator --org ${JSON.stringify(org)} --username admin --bolt-path /var/lib/influxdb2/influxd.bolt`,
	);
	if (recovery.exitCode !== 0) {
		throw new Error('Failed to recover InfluxDB access token.');
	}

	const token = extractRecoveryToken(recovery.output);
	if (!token) {
		throw new Error('Failed to parse recovered InfluxDB access token.');
	}

	const dockerMeta = await restartManagedDbContainer(instance.docker);
	const headers = buildInfluxHeaders(token);
	await waitForInfluxReady(baseUrl, headers);
	await persistRecoveredToken(instance, token, dockerMeta);

	return { headers, org };
}

async function resolveOrg(
	instance,
	baseUrl,
	headers,
	preferredOrg,
	preferredBucket,
	allowRecover = true,
) {
	const trimmedPreferredOrg = String(preferredOrg || '').trim();
	const trimmedPreferredBucket = String(preferredBucket || '').trim();

	if (trimmedPreferredOrg) {
		const response = await fetch(
			`${baseUrl}/api/v2/orgs?org=${encodeURIComponent(trimmedPreferredOrg)}`,
			{ headers },
		);
		if (response.ok) {
			const payload = await response.json();
			const orgItem = (payload.orgs || []).find(
				(item) => item.name === trimmedPreferredOrg,
			);
			if (orgItem?.id && orgItem?.name) {
				return { id: orgItem.id, name: orgItem.name, headers };
			}
		}
	}

	const fallbackResponse = await fetch(`${baseUrl}/api/v2/orgs`, { headers });
	if (fallbackResponse.ok) {
		const fallbackPayload = await fallbackResponse.json();
		const orgItem = (fallbackPayload.orgs || []).find(
			(item) => item?.id && item?.name,
		);
		if (orgItem?.id && orgItem?.name) {
			return { id: orgItem.id, name: orgItem.name, headers };
		}
	}

	const bucketUrl = trimmedPreferredBucket
		? `${baseUrl}/api/v2/buckets?name=${encodeURIComponent(trimmedPreferredBucket)}`
		: `${baseUrl}/api/v2/buckets`;
	const bucketResponse = await fetch(bucketUrl, { headers });
	if (bucketResponse.ok) {
		const bucketPayload = await bucketResponse.json();
		const bucketItem = (bucketPayload.buckets || []).find(
			(item) => item?.orgID,
		);
		if (bucketItem?.orgID) {
			return {
				id: bucketItem.orgID,
				name: trimmedPreferredOrg,
				headers,
			};
		}
	}

	if (allowRecover) {
		const recovered = await recoverManagedInfluxAccess(
			instance,
			baseUrl,
			trimmedPreferredOrg,
		);
		if (recovered?.headers) {
			return resolveOrg(
				instance,
				baseUrl,
				recovered.headers,
				trimmedPreferredOrg,
				trimmedPreferredBucket,
				false,
			);
		}
	}

	throw new Error('Failed to resolve InfluxDB org.');
}

async function listDatabases(instance) {
	return withInstanceConnection(instance, async ({ baseUrl, headers, org }) => {
		const resolvedOrg = await resolveOrg(
			instance,
			baseUrl,
			headers,
			org,
			instance?.database,
		);
		const response = await fetch(
			`${baseUrl}/api/v2/buckets?orgID=${encodeURIComponent(resolvedOrg.id)}`,
			{ headers: resolvedOrg.headers },
		);
		if (!response.ok) {
			throw new Error('Failed to list InfluxDB buckets.');
		}
		const payload = await response.json();
		return (payload.buckets || []).map((bucket) => bucket.name).filter(Boolean);
	});
}

async function listEntities(instance, database) {
	return withInstanceConnection(
		instance,
		async ({ baseUrl, headers, org, bucket }) => {
			const resolvedOrg = await resolveOrg(
				instance,
				baseUrl,
				headers,
				org,
				database || bucket,
			);
			const targetBucket = database || bucket;
			if (!targetBucket) {
				return [];
			}

			const flux = `import \"influxdata/influxdb/schema\"\nschema.measurements(bucket: \"${targetBucket}\")`;
			const response = await fetch(
				`${baseUrl}/api/v2/query?orgID=${encodeURIComponent(resolvedOrg.id)}`,
				{
					method: 'POST',
					headers: {
						...resolvedOrg.headers,
						'Content-Type': 'application/json',
						Accept: 'text/csv',
					},
					body: JSON.stringify({ query: flux }),
				},
			);
			if (!response.ok) {
				throw new Error('Failed to list InfluxDB measurements.');
			}
			const rows = toCsvRows(await response.text());
			return rows
				.map((row) => row._value)
				.filter(Boolean)
				.filter((value, index, arr) => arr.indexOf(value) === index)
				.sort();
		},
	);
}

async function getData(instance, { entity, database, limit, offset }) {
	return withInstanceConnection(
		instance,
		async ({ baseUrl, headers, org, bucket }) => {
			const resolvedOrg = await resolveOrg(
				instance,
				baseUrl,
				headers,
				org,
				database || bucket,
			);
			const targetBucket = database || bucket;
			if (!targetBucket) {
				throw new Error('Bucket is required.');
			}

			const flux = `from(bucket: \"${targetBucket}\")\n  |> range(start: -30d)\n  |> filter(fn: (r) => r._measurement == \"${entity}\")\n  |> limit(n: ${Number(limit)}, offset: ${Number(offset)})`;
			const response = await fetch(
				`${baseUrl}/api/v2/query?orgID=${encodeURIComponent(resolvedOrg.id)}`,
				{
					method: 'POST',
					headers: {
						...resolvedOrg.headers,
						'Content-Type': 'application/json',
						Accept: 'text/csv',
					},
					body: JSON.stringify({ query: flux }),
				},
			);
			if (!response.ok) {
				throw new Error('Failed to load InfluxDB measurement data.');
			}
			const rows = toCsvRows(await response.text());
			return { rows, count: rows.length };
		},
	);
}

async function runQuery(instance, query) {
	return withInstanceConnection(instance, async ({ baseUrl, headers, org }) => {
		const resolvedOrg = await resolveOrg(
			instance,
			baseUrl,
			headers,
			org,
			instance?.database,
		);
		const response = await fetch(
			`${baseUrl}/api/v2/query?orgID=${encodeURIComponent(resolvedOrg.id)}`,
			{
				method: 'POST',
				headers: {
					...resolvedOrg.headers,
					'Content-Type': 'application/json',
					Accept: 'text/csv',
				},
				body: JSON.stringify({ query: String(query) }),
			},
		);
		if (!response.ok) {
			throw new Error('InfluxDB query failed.');
		}
		const rows = toCsvRows(await response.text());
		return { rows, rowCount: rows.length };
	});
}

async function createDatabase(instance, name) {
	return withInstanceConnection(instance, async ({ baseUrl, headers, org }) => {
		const resolvedOrg = await resolveOrg(
			instance,
			baseUrl,
			headers,
			org,
			instance?.database,
		);
		const response = await fetch(`${baseUrl}/api/v2/buckets`, {
			method: 'POST',
			headers: {
				...resolvedOrg.headers,
				'Content-Type': 'application/json',
			},
			body: JSON.stringify({ name, orgID: resolvedOrg.id }),
		});
		if (!response.ok) {
			throw new Error('Failed to create InfluxDB bucket.');
		}
		return { ok: true, name };
	});
}

async function createTable(instance, { database, name }) {
	return withInstanceConnection(instance, async ({ org, bucket }) => {
		const targetBucket = database || bucket;
		if (!targetBucket) {
			throw new Error('Bucket is required.');
		}
		// Measurements are created when data points are written, so we keep this
		// operation consistent across DB types with a successful no-op.
		return { ok: true, name, database: targetBucket, org };
	});
}

async function dropDatabase(instance, name) {
	return withInstanceConnection(instance, async ({ baseUrl, headers, org }) => {
		const resolvedOrg = await resolveOrg(
			instance,
			baseUrl,
			headers,
			org,
			name || instance?.database,
		);
		const findResponse = await fetch(
			`${baseUrl}/api/v2/buckets?orgID=${encodeURIComponent(resolvedOrg.id)}&name=${encodeURIComponent(name)}`,
			{ headers: resolvedOrg.headers },
		);
		if (!findResponse.ok) {
			throw new Error('Failed to resolve InfluxDB bucket.');
		}
		const payload = await findResponse.json();
		const bucketId = payload.buckets?.[0]?.id;
		if (!bucketId) {
			return { ok: true, name };
		}

		const deleteResponse = await fetch(
			`${baseUrl}/api/v2/buckets/${bucketId}`,
			{
				method: 'DELETE',
				headers: resolvedOrg.headers,
			},
		);
		if (!deleteResponse.ok) {
			throw new Error('Failed to delete InfluxDB bucket.');
		}
		return { ok: true, name };
	});
}

async function dropEntity(instance, { database, name }) {
	return withInstanceConnection(
		instance,
		async ({ baseUrl, headers, org, bucket }) => {
			const resolvedOrg = await resolveOrg(
				instance,
				baseUrl,
				headers,
				org,
				database || bucket,
			);
			const targetBucket = database || bucket;
			if (!targetBucket) {
				throw new Error('Bucket is required.');
			}

			const response = await fetch(
				`${baseUrl}/api/v2/delete?orgID=${encodeURIComponent(resolvedOrg.id)}&bucket=${encodeURIComponent(targetBucket)}`,
				{
					method: 'POST',
					headers: {
						...resolvedOrg.headers,
						'Content-Type': 'application/json',
					},
					body: JSON.stringify({
						start: '1970-01-01T00:00:00Z',
						stop: new Date().toISOString(),
						predicate: `_measurement=\"${String(name)}\"`,
					}),
				},
			);
			if (!response.ok) {
				throw new Error('Failed to delete InfluxDB measurement data.');
			}
			return { ok: true, name };
		},
	);
}

async function listUsers(instance) {
	return withInstanceConnection(instance, async ({ baseUrl, headers }) => {
		const response = await fetch(`${baseUrl}/api/v2/users`, { headers });
		if (!response.ok) {
			throw new Error('Failed to list InfluxDB users.');
		}
		const payload = await response.json();
		return (payload.users || []).map((user) => ({
			username: user.name,
			host: null,
			id: user.id,
		}));
	});
}

async function createUser() {
	throw new Error(
		'InfluxDB user management is not supported by this API endpoint.',
	);
}

async function updateUser() {
	throw new Error(
		'InfluxDB user updates are not supported by this API endpoint.',
	);
}

async function listPermissions() {
	return [];
}

async function setPermission() {
	throw new Error(
		'InfluxDB permission changes are not supported by this API endpoint.',
	);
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
