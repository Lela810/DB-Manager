const BASE_URL = import.meta.env.VITE_API_URL || '/api';
let authToken = '';

export function setAuthToken(token) {
	authToken = String(token || '').trim();
}

async function request(path, options = {}) {
	const useAuth = options.skipAuth !== true;
	const headers = {
		'Content-Type': 'application/json',
		...(options.headers || {}),
	};
	if (useAuth && authToken) {
		headers.Authorization = `Bearer ${authToken}`;
	}

	const fetchOptions = { ...options };
	delete fetchOptions.skipAuth;

	const response = await fetch(`${BASE_URL}${path}`, {
		headers,
		...fetchOptions,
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
	getSetupStatus: () => request('/setup/status', { skipAuth: true }),
	initializeSetup: (payload) =>
		request('/setup', {
			method: 'POST',
			body: JSON.stringify(payload),
			skipAuth: true,
		}),
	login: (password) =>
		request('/auth/login', {
			method: 'POST',
			body: JSON.stringify({ password }),
			skipAuth: true,
		}),
	changePassword: (payload) =>
		request('/auth/password', {
			method: 'POST',
			body: JSON.stringify(payload),
		}),
	getAuthSession: () => request('/auth/session'),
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
	getInstanceConfigFile: (id) => request(`/instances/${id}/config-file`),
	getInstanceConfigOptions: (id) => request(`/instances/${id}/config-options`),
	updateInstanceConfigFile: (id, content, restart = true) =>
		request(`/instances/${id}/config-file`, {
			method: 'PUT',
			body: JSON.stringify({ content, restart }),
		}),
	updateInstanceConfigOptions: (id, values, restart = true) =>
		request(`/instances/${id}/config-options`, {
			method: 'PUT',
			body: JSON.stringify({ values, restart }),
		}),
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
	deleteDatabase: (id, name) =>
		request(`/explorer/${id}/databases/${encodeURIComponent(name)}`, {
			method: 'DELETE',
		}),
	createTable: (id, database, name) =>
		request(`/explorer/${id}/tables`, {
			method: 'POST',
			body: JSON.stringify({ database, name }),
		}),
	deleteEntity: (id, name, database = '') =>
		request(
			`/explorer/${id}/entities/${encodeURIComponent(name)}?database=${encodeURIComponent(database)}`,
			{
				method: 'DELETE',
			},
		),
	runQuery: (id, query, params = []) =>
		request(`/explorer/${id}/query`, {
			method: 'POST',
			body: JSON.stringify({ query, params }),
		}),
};
