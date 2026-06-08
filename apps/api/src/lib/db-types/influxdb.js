import { InfluxDB } from '@influxdata/influxdb-client';
import {
	BucketsAPI,
	DeleteAPI,
	OrgsAPI,
	UsersAPI,
} from '@influxdata/influxdb-client-apis';
import { withInstanceConnection } from '../connectors.js';
import {
	execManagedDbContainerCommand,
	restartManagedDbContainer,
} from '../dockerManager.js';
import { getInstances, saveInstances } from '../store.js';

function tokenFromHeaders(headers) {
	const authHeader = String(
		headers?.Authorization || headers?.authorization || '',
	);
	if (!authHeader.toLowerCase().startsWith('token ')) {
		return '';
	}
	return authHeader.slice(6).trim();
}

function createInfluxClient(baseUrl, token) {
	const trimmedToken = String(token || '').trim();
	if (!trimmedToken) {
		throw new Error('InfluxDB token is required.');
	}
	return new InfluxDB({ url: baseUrl, token: trimmedToken });
}

function escapeFluxString(value) {
	return String(value || '')
		.replace(/\\/g, '\\\\')
		.replace(/"/g, '\\"');
}

async function collectFluxRows(client, orgName, fluxQuery) {
	const queryApi = client.getQueryApi(orgName);
	return queryApi.collectRows(String(fluxQuery), (values, tableMeta) =>
		tableMeta.toObject(values),
	);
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

async function waitForInfluxReady(baseUrl, token) {
	const headers = token ? { Authorization: `Token ${token}` } : {};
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
	await waitForInfluxReady(baseUrl, token);
	await persistRecoveredToken(instance, token, dockerMeta);

	return { token, org };
}

async function resolveOrg(
	instance,
	baseUrl,
	token,
	preferredOrg,
	preferredBucket,
	allowRecover = true,
) {
	const client = createInfluxClient(baseUrl, token);
	const orgsApi = new OrgsAPI(client);
	const bucketsApi = new BucketsAPI(client);
	const trimmedPreferredOrg = String(preferredOrg || '').trim();
	const trimmedPreferredBucket = String(preferredBucket || '').trim();

	if (trimmedPreferredOrg) {
		const orgPayload = await orgsApi.getOrgs({ org: trimmedPreferredOrg });
		const orgItem = (orgPayload.orgs || []).find(
			(item) => item?.id && item?.name === trimmedPreferredOrg,
		);
		if (orgItem?.id && orgItem?.name) {
			return { id: orgItem.id, name: orgItem.name, token };
		}
	}

	const fallbackOrgs = await orgsApi.getOrgs();
	const fallbackOrg = (fallbackOrgs.orgs || []).find(
		(item) => item?.id && item?.name,
	);
	if (fallbackOrg?.id && fallbackOrg?.name) {
		return { id: fallbackOrg.id, name: fallbackOrg.name, token };
	}

	const bucketPayload = await bucketsApi.getBuckets(
		trimmedPreferredBucket ? { name: trimmedPreferredBucket } : {},
	);
	const bucketItem = (bucketPayload.buckets || []).find((item) => item?.orgID);
	if (bucketItem?.orgID) {
		const orgByIdPayload = await orgsApi.getOrgs({ orgID: bucketItem.orgID });
		const orgById = (orgByIdPayload.orgs || []).find(
			(item) => item?.id === bucketItem.orgID,
		);
		if (orgById?.id && orgById?.name) {
			return { id: orgById.id, name: orgById.name, token };
		}
	}

	if (allowRecover) {
		const recovered = await recoverManagedInfluxAccess(
			instance,
			baseUrl,
			trimmedPreferredOrg,
		);
		if (recovered?.token) {
			return resolveOrg(
				instance,
				baseUrl,
				recovered.token,
				trimmedPreferredOrg,
				trimmedPreferredBucket,
				false,
			);
		}
	}

	throw new Error('Failed to resolve InfluxDB org.');
}

async function findBucketByName(client, orgID, name) {
	const bucketsApi = new BucketsAPI(client);
	const payload = await bucketsApi.getBuckets({ orgID, name });
	return (payload.buckets || []).find(
		(bucket) => bucket?.id && bucket?.name === name,
	);
}

async function findUserByName(client, username) {
	const usersApi = new UsersAPI(client);
	const payload = await usersApi.getUsers({ name: username });
	return (payload.users || []).find((user) => user?.name === username);
}

async function listDatabases(instance) {
	return withInstanceConnection(instance, async ({ baseUrl, headers, org }) => {
		const token =
			tokenFromHeaders(headers) || String(instance.password || '').trim();
		const resolvedOrg = await resolveOrg(
			instance,
			baseUrl,
			token,
			org,
			instance?.database,
		);
		const client = createInfluxClient(baseUrl, resolvedOrg.token);
		const bucketsApi = new BucketsAPI(client);
		const payload = await bucketsApi.getBuckets({ orgID: resolvedOrg.id });
		return (payload.buckets || []).map((bucket) => bucket.name).filter(Boolean);
	});
}

async function listEntities(instance, database) {
	return withInstanceConnection(
		instance,
		async ({ baseUrl, headers, org, bucket }) => {
			const token =
				tokenFromHeaders(headers) || String(instance.password || '').trim();
			const resolvedOrg = await resolveOrg(
				instance,
				baseUrl,
				token,
				org,
				database || bucket,
			);
			const targetBucket = database || bucket;
			if (!targetBucket) {
				return [];
			}

			const client = createInfluxClient(baseUrl, resolvedOrg.token);
			const safeBucket = escapeFluxString(targetBucket);
			const rows = await collectFluxRows(
				client,
				resolvedOrg.name,
				`import "influxdata/influxdb/schema"\nschema.measurements(bucket: "${safeBucket}")`,
			);
			return rows
				.map((row) => row?._value)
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
			const token =
				tokenFromHeaders(headers) || String(instance.password || '').trim();
			const resolvedOrg = await resolveOrg(
				instance,
				baseUrl,
				token,
				org,
				database || bucket,
			);
			const targetBucket = database || bucket;
			if (!targetBucket) {
				throw new Error('Bucket is required.');
			}

			const rowLimit = Math.max(Number(limit) || 100, 1);
			const rowOffset = Math.max(Number(offset) || 0, 0);
			const safeBucket = escapeFluxString(targetBucket);
			const safeEntity = escapeFluxString(entity);
			const flux = `from(bucket: "${safeBucket}")\n  |> range(start: -30d)\n  |> filter(fn: (r) => r._measurement == "${safeEntity}")\n  |> limit(n: ${rowLimit}, offset: ${rowOffset})`;
			const client = createInfluxClient(baseUrl, resolvedOrg.token);
			const rows = await collectFluxRows(client, resolvedOrg.name, flux);
			return { rows, count: rows.length };
		},
	);
}

async function runQuery(instance, query) {
	return withInstanceConnection(instance, async ({ baseUrl, headers, org }) => {
		const token =
			tokenFromHeaders(headers) || String(instance.password || '').trim();
		const resolvedOrg = await resolveOrg(
			instance,
			baseUrl,
			token,
			org,
			instance?.database,
		);
		const client = createInfluxClient(baseUrl, resolvedOrg.token);
		const rows = await collectFluxRows(client, resolvedOrg.name, String(query));
		return { rows, rowCount: rows.length };
	});
}

async function createDatabase(instance, name) {
	return withInstanceConnection(instance, async ({ baseUrl, headers, org }) => {
		const token =
			tokenFromHeaders(headers) || String(instance.password || '').trim();
		const resolvedOrg = await resolveOrg(
			instance,
			baseUrl,
			token,
			org,
			instance?.database,
		);
		const client = createInfluxClient(baseUrl, resolvedOrg.token);
		const bucketsApi = new BucketsAPI(client);
		await bucketsApi.postBuckets({ body: { name, orgID: resolvedOrg.id } });
		return { ok: true, name };
	});
}

async function createTable(instance, { database, name }) {
	return withInstanceConnection(instance, async ({ org, bucket }) => {
		const targetBucket = database || bucket;
		if (!targetBucket) {
			throw new Error('Bucket is required.');
		}
		// Measurements are created when points are written.
		return { ok: true, name, database: targetBucket, org };
	});
}

async function dropDatabase(instance, name) {
	return withInstanceConnection(instance, async ({ baseUrl, headers, org }) => {
		const token =
			tokenFromHeaders(headers) || String(instance.password || '').trim();
		const resolvedOrg = await resolveOrg(
			instance,
			baseUrl,
			token,
			org,
			name || instance?.database,
		);
		const client = createInfluxClient(baseUrl, resolvedOrg.token);
		const bucket = await findBucketByName(client, resolvedOrg.id, name);
		if (!bucket?.id) {
			return { ok: true, name };
		}
		const bucketsApi = new BucketsAPI(client);
		await bucketsApi.deleteBucketsID({ bucketID: bucket.id });
		return { ok: true, name };
	});
}

async function dropEntity(instance, { database, name }) {
	return withInstanceConnection(
		instance,
		async ({ baseUrl, headers, org, bucket }) => {
			const token =
				tokenFromHeaders(headers) || String(instance.password || '').trim();
			const resolvedOrg = await resolveOrg(
				instance,
				baseUrl,
				token,
				org,
				database || bucket,
			);
			const targetBucket = database || bucket;
			if (!targetBucket) {
				throw new Error('Bucket is required.');
			}

			const client = createInfluxClient(baseUrl, resolvedOrg.token);
			const deleteApi = new DeleteAPI(client);
			const escapedName = String(name || '').replace(/"/g, '\\"');
			await deleteApi.postDelete({
				orgID: resolvedOrg.id,
				bucket: targetBucket,
				body: {
					start: '1970-01-01T00:00:00Z',
					stop: new Date().toISOString(),
					predicate: `_measurement="${escapedName}"`,
				},
			});
			return { ok: true, name };
		},
	);
}

async function listUsers(instance) {
	return withInstanceConnection(instance, async ({ baseUrl, headers }) => {
		const token =
			tokenFromHeaders(headers) || String(instance.password || '').trim();
		const client = createInfluxClient(baseUrl, token);
		const usersApi = new UsersAPI(client);
		const payload = await usersApi.getUsers();
		return (payload.users || []).map((user) => ({
			username: user.name,
			host: null,
			id: user.id,
		}));
	});
}

async function createUser(instance, { username, password, host }) {
	return withInstanceConnection(instance, async ({ baseUrl, headers }) => {
		const token =
			tokenFromHeaders(headers) || String(instance.password || '').trim();
		const client = createInfluxClient(baseUrl, token);
		const usersApi = new UsersAPI(client);
		const user = await usersApi.postUsers({ body: { name: username } });
		await usersApi.postUsersIDPassword({
			userID: user.id,
			body: { password },
		});
		return { ok: true, username, host, id: user.id };
	});
}

async function updateUser(instance, { username, password }) {
	return withInstanceConnection(instance, async ({ baseUrl, headers }) => {
		const token =
			tokenFromHeaders(headers) || String(instance.password || '').trim();
		const client = createInfluxClient(baseUrl, token);
		const user = await findUserByName(client, username);
		if (!user?.id) {
			throw new Error('InfluxDB user not found.');
		}

		const usersApi = new UsersAPI(client);
		await usersApi.postUsersIDPassword({
			userID: user.id,
			body: { password },
		});
		return { ok: true, username, id: user.id };
	});
}

async function listPermissions(instance, { database }) {
	return withInstanceConnection(instance, async ({ baseUrl, headers, org }) => {
		const token =
			tokenFromHeaders(headers) || String(instance.password || '').trim();
		const resolvedOrg = await resolveOrg(
			instance,
			baseUrl,
			token,
			org,
			database || instance?.database,
		);
		const client = createInfluxClient(baseUrl, resolvedOrg.token);
		const usersApi = new UsersAPI(client);
		const bucketsApi = new BucketsAPI(client);
		const usersPayload = await usersApi.getUsers();
		const users = (usersPayload.users || []).filter(
			(user) => user?.id && user?.name,
		);
		const bucket = await findBucketByName(client, resolvedOrg.id, database);
		if (!bucket?.id) {
			return users.map((user) => ({
				username: user.name,
				host: null,
				database,
				hasAccess: false,
			}));
		}

		const [membersPayload, ownersPayload] = await Promise.all([
			bucketsApi.getBucketsIDMembers({ bucketID: bucket.id }),
			bucketsApi.getBucketsIDOwners({ bucketID: bucket.id }),
		]);

		const accessUserIds = new Set([
			...(membersPayload.users || []).map((user) => user.id).filter(Boolean),
			...(ownersPayload.users || []).map((user) => user.id).filter(Boolean),
		]);

		return users.map((user) => ({
			username: user.name,
			host: null,
			database,
			hasAccess: accessUserIds.has(user.id),
		}));
	});
}

async function setPermission(instance, { username, database, hasAccess }) {
	return withInstanceConnection(instance, async ({ baseUrl, headers, org }) => {
		const token =
			tokenFromHeaders(headers) || String(instance.password || '').trim();
		const resolvedOrg = await resolveOrg(
			instance,
			baseUrl,
			token,
			org,
			database || instance?.database,
		);
		const client = createInfluxClient(baseUrl, resolvedOrg.token);
		const bucket = await findBucketByName(client, resolvedOrg.id, database);
		if (!bucket?.id) {
			throw new Error('InfluxDB bucket not found.');
		}

		const user = await findUserByName(client, username);
		if (!user?.id) {
			throw new Error('InfluxDB user not found.');
		}

		const bucketsApi = new BucketsAPI(client);
		if (hasAccess) {
			await bucketsApi.postBucketsIDMembers({
				bucketID: bucket.id,
				body: { id: user.id, name: user.name },
			});
		} else {
			try {
				await bucketsApi.deleteBucketsIDMembersID({
					bucketID: bucket.id,
					userID: user.id,
				});
			} catch {
				// ignore if user is not a bucket member
			}
			try {
				await bucketsApi.deleteBucketsIDOwnersID({
					bucketID: bucket.id,
					userID: user.id,
				});
			} catch {
				// ignore if user is not a bucket owner
			}
		}

		return { ok: true, username, database, hasAccess };
	});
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
