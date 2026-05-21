import { withInstanceConnection } from '../connectors.js';

function parsePrometheusResult(payload) {
	return payload?.data?.result || [];
}

async function listDatabases(instance) {
	return withInstanceConnection(instance, async () => {
		return [instance.database || 'prometheus'];
	});
}

async function listEntities(instance) {
	return withInstanceConnection(instance, async ({ baseUrl }) => {
		const response = await fetch(`${baseUrl}/api/v1/label/__name__/values`);
		if (!response.ok) {
			throw new Error('Failed to list Prometheus metrics.');
		}
		const payload = await response.json();
		if (payload.status !== 'success') {
			throw new Error('Failed to list Prometheus metrics.');
		}
		return Array.isArray(payload.data) ? payload.data : [];
	});
}

async function getData(instance, { entity }) {
	return withInstanceConnection(instance, async ({ baseUrl }) => {
		const response = await fetch(
			`${baseUrl}/api/v1/query?query=${encodeURIComponent(entity)}`,
		);
		if (!response.ok) {
			throw new Error('Failed to load Prometheus metric data.');
		}
		const payload = await response.json();
		if (payload.status !== 'success') {
			throw new Error(payload.error || 'Prometheus query failed.');
		}
		const rows = parsePrometheusResult(payload).map((item) => ({
			metric: item.metric,
			value: item.value,
		}));
		return { rows, count: rows.length };
	});
}

async function runQuery(instance, query) {
	return withInstanceConnection(instance, async ({ baseUrl }) => {
		const response = await fetch(
			`${baseUrl}/api/v1/query?query=${encodeURIComponent(String(query))}`,
		);
		if (!response.ok) {
			throw new Error('Prometheus query failed.');
		}
		const payload = await response.json();
		if (payload.status !== 'success') {
			throw new Error(payload.error || 'Prometheus query failed.');
		}
		const rows = parsePrometheusResult(payload);
		return { rows, rowCount: rows.length, resultType: payload?.data?.resultType };
	});
}

async function createDatabase() {
	throw new Error('Prometheus does not support creating databases.');
}

async function createTable() {
	throw new Error('Prometheus does not support creating entities.');
}

async function dropDatabase() {
	throw new Error('Prometheus does not support deleting databases.');
}

async function dropEntity() {
	throw new Error('Prometheus does not support deleting entities.');
}

async function listUsers() {
	return [];
}

async function createUser() {
	throw new Error('Prometheus user management is not supported.');
}

async function updateUser() {
	throw new Error('Prometheus user management is not supported.');
}

async function listPermissions() {
	return [];
}

async function setPermission() {
	throw new Error('Prometheus permission management is not supported.');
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
