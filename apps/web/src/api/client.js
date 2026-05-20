const BASE_URL = import.meta.env.VITE_API_URL || '/api';

async function request(path, options = {}) {
	const response = await fetch(`${BASE_URL}${path}`, {
		headers: {
			'Content-Type': 'application/json',
			...(options.headers || {}),
		},
		...options,
	});

	if (!response.ok) {
		const body = await response.json().catch(() => ({}));
		throw new Error(body.error || body.errors?.join(' ') || 'API error');
	}

	if (response.status === 204) {
		return null;
	}

	return response.json();
}

export const api = {
	getRuntimeInfo: () => request('/runtime'),
	getSystemMetrics: () => request('/system/metrics'),
	getInstances: () => request('/instances'),
	createInstance: (payload) =>
		request('/instances', { method: 'POST', body: JSON.stringify(payload) }),
	updateInstance: (id, payload) =>
		request(`/instances/${id}`, {
			method: 'PUT',
			body: JSON.stringify(payload),
		}),
	deleteInstance: (id) => request(`/instances/${id}`, { method: 'DELETE' }),
	testInstance: (id) => request(`/instances/${id}/test`, { method: 'POST' }),
	startInstance: (id) => request(`/instances/${id}/start`, { method: 'POST' }),
	stopInstance: (id) => request(`/instances/${id}/stop`, { method: 'POST' }),
	getInstanceMetrics: (id) => request(`/instances/${id}/metrics`),
	getContainerDetails: (id) => request(`/instances/${id}/container-details`),
	getInstanceLogs: (id, tail = 300) =>
		request(`/instances/${id}/logs?tail=${encodeURIComponent(tail)}`),
	createInstanceShellSession: (id) =>
		request(`/instances/${id}/shell/session`, {
			method: 'POST',
		}),
	readInstanceShellSessionOutput: (id, sessionId, since = 0) =>
		request(
			`/instances/${id}/shell/session/${encodeURIComponent(sessionId)}/output?since=${encodeURIComponent(since)}`,
		),
	sendInstanceShellSessionInput: (id, sessionId, input) =>
		request(
			`/instances/${id}/shell/session/${encodeURIComponent(sessionId)}/input`,
			{
				method: 'POST',
				body: JSON.stringify({ input }),
			},
		),
	closeInstanceShellSession: (id, sessionId) =>
		request(`/instances/${id}/shell/session/${encodeURIComponent(sessionId)}`, {
			method: 'DELETE',
		}),
	runInstanceShellCommand: (id, command) =>
		request(`/instances/${id}/shell`, {
			method: 'POST',
			body: JSON.stringify({ command }),
		}),
	getDatabaseUsers: (id, database = '') =>
		request(`/instances/${id}/users?database=${encodeURIComponent(database)}`),
	createDatabaseUser: (id, payload) =>
		request(`/instances/${id}/users`, {
			method: 'POST',
			body: JSON.stringify(payload),
		}),
	updateDatabaseUser: (id, username, payload) =>
		request(`/instances/${id}/users/${encodeURIComponent(username)}`, {
			method: 'PUT',
			body: JSON.stringify(payload),
		}),
	getDatabasePermissions: (id, database) =>
		request(
			`/instances/${id}/permissions?database=${encodeURIComponent(database)}`,
		),
	setDatabasePermission: (id, database, username, payload) =>
		request(
			`/instances/${id}/permissions/${encodeURIComponent(username)}?database=${encodeURIComponent(database)}`,
			{
				method: 'PUT',
				body: JSON.stringify(payload),
			},
		),
	getDatabases: (id) => request(`/explorer/${id}/databases`),
	getEntities: (id) => request(`/explorer/${id}/entities`),
	getEntitiesInDatabase: (id, database) =>
		request(
			`/explorer/${id}/entities?database=${encodeURIComponent(database)}`,
		),
	getEntityData: (id, entity, limit = 100, offset = 0, database = '') =>
		request(
			`/explorer/${id}/data?entity=${encodeURIComponent(entity)}&limit=${limit}&offset=${offset}&database=${encodeURIComponent(database)}`,
		),
	createDatabase: (id, name) =>
		request(`/explorer/${id}/databases`, {
			method: 'POST',
			body: JSON.stringify({ name }),
		}),
	createTable: (id, database, name) =>
		request(`/explorer/${id}/tables`, {
			method: 'POST',
			body: JSON.stringify({ database, name }),
		}),
	runQuery: (id, query, params = []) =>
		request(`/explorer/${id}/query`, {
			method: 'POST',
			body: JSON.stringify({ query, params }),
		}),
};
