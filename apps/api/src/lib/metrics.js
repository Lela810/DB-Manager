import os from 'os';
import si from 'systeminformation';
import { withInstanceConnection } from './connectors.js';

function toWholeNumber(value) {
	return Number.parseInt(value, 10) || 0;
}

function toRoundedNumber(value) {
	return Number(Number(value || 0).toFixed(2));
}

export async function collectSystemMetrics() {
	const ts = new Date().toISOString();
	const [cpuLoad, mem, fsSize] = await Promise.all([
		si.currentLoad(),
		si.mem(),
		si.fsSize(),
	]);

	return {
		ts,
		host: os.hostname(),
		uptimeSeconds: os.uptime(),
		cpuLoadPercent: Number(cpuLoad.currentLoad.toFixed(2)),
		memoryUsedGB: Number((mem.used / 1024 / 1024 / 1024).toFixed(2)),
		memoryTotalGB: Number((mem.total / 1024 / 1024 / 1024).toFixed(2)),
		disks: fsSize.map((disk) => ({
			mount: disk.mount,
			usedGB: Number((disk.used / 1024 / 1024 / 1024).toFixed(2)),
			totalGB: Number((disk.size / 1024 / 1024 / 1024).toFixed(2)),
			usePercent: Number(disk.use.toFixed(2)),
		})),
	};
}

export async function collectInstanceMetrics(instance) {
	return withInstanceConnection(instance, async (ctx) => {
		if (ctx.type === 'mariadb' || ctx.type === 'mysql') {
			const [statusRows, summaryRows] = await Promise.all([
				ctx.conn.query("SHOW STATUS LIKE 'Threads_connected'"),
				ctx.conn.query(`
					SELECT
						COUNT(DISTINCT table_schema) AS databaseCount,
						COUNT(*) AS tableCount,
						COALESCE(SUM(table_rows), 0) AS entryCount,
						COALESCE(SUM(data_length + index_length), 0) AS storageUsageBytes
					FROM information_schema.tables
					WHERE table_schema NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')
				`),
			]);
			const summary = summaryRows[0] || {};
			return {
				ts: new Date().toISOString(),
				engine: ctx.type === 'mysql' ? 'MySQL' : 'MariaDB',
				activeConnections: toWholeNumber(statusRows[0]?.Value),
				databaseCount: toWholeNumber(summary.databaseCount),
				tableCount: toWholeNumber(summary.tableCount),
				entryCount: toWholeNumber(summary.entryCount),
				storageUsageBytes: Number(summary.storageUsageBytes || 0),
				objectCount: toWholeNumber(summary.tableCount),
			};
		}

		if (ctx.type === 'postgres') {
			const [connRows, databaseRows, tableRows, entryRows, sizeRows] =
				await Promise.all([
					ctx.client.query(
						'SELECT COUNT(*)::int AS count FROM pg_stat_activity',
					),
					ctx.client.query(
						'SELECT COUNT(*)::int AS count FROM pg_database WHERE datistemplate = false',
					),
					ctx.client.query(
						"SELECT COUNT(*)::int AS count FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema')",
					),
					ctx.client.query(
						'SELECT COALESCE(SUM(n_live_tup), 0)::bigint AS count FROM pg_stat_user_tables',
					),
					ctx.client.query(
						'SELECT pg_database_size(current_database())::bigint AS bytes',
					),
				]);
			return {
				ts: new Date().toISOString(),
				engine: 'PostgreSQL',
				activeConnections: toWholeNumber(connRows.rows[0]?.count),
				databaseCount: toWholeNumber(databaseRows.rows[0]?.count),
				tableCount: toWholeNumber(tableRows.rows[0]?.count),
				entryCount: toWholeNumber(entryRows.rows[0]?.count),
				storageUsageBytes: Number(sizeRows.rows[0]?.bytes || 0),
				objectCount: toWholeNumber(tableRows.rows[0]?.count),
			};
		}

		if (ctx.type === 'influxdb') {
			const [bucketsResponse, metricsResponse] = await Promise.all([
				fetch(
					`${ctx.baseUrl}/api/v2/buckets?org=${encodeURIComponent(ctx.org || '')}`,
					{ headers: ctx.headers || {} },
				),
				fetch(`${ctx.baseUrl}/metrics`),
			]);

			if (!bucketsResponse.ok) {
				throw new Error('Failed to fetch InfluxDB metrics.');
			}

			const bucketsPayload = await bucketsResponse.json();
			const metricsText = metricsResponse.ok
				? await metricsResponse.text()
				: '';

			const seriesMatch = metricsText.match(
				/^influxdb_storage_series\s+(\d+(?:\.\d+)?)$/m,
			);
			const storageMatch = metricsText.match(
				/^influxdb_storage_disk_bytes\s+(\d+(?:\.\d+)?)$/m,
			);

			const bucketCount = (bucketsPayload.buckets || []).length;
			return {
				ts: new Date().toISOString(),
				engine: 'InfluxDB',
				activeConnections: 0,
				databaseCount: toWholeNumber(bucketCount),
				tableCount: 0,
				entryCount: toWholeNumber(seriesMatch?.[1]),
				storageUsageBytes: Number(storageMatch?.[1] || 0),
				objectCount: toWholeNumber(seriesMatch?.[1]),
			};
		}

		if (ctx.type === 'prometheus') {
			const [targetsResponse, metricsResponse] = await Promise.all([
				fetch(`${ctx.baseUrl}/api/v1/targets`),
				fetch(`${ctx.baseUrl}/api/v1/label/__name__/values`),
			]);

			if (!targetsResponse.ok || !metricsResponse.ok) {
				throw new Error('Failed to fetch Prometheus metrics.');
			}

			const targetsPayload = await targetsResponse.json();
			const metricsPayload = await metricsResponse.json();
			const activeTargets =
				targetsPayload?.data?.activeTargets?.length || 0;
			const metricNames = Array.isArray(metricsPayload?.data)
				? metricsPayload.data
				: [];

			return {
				ts: new Date().toISOString(),
				engine: 'Prometheus',
				activeConnections: toWholeNumber(activeTargets),
				databaseCount: 1,
				tableCount: toWholeNumber(metricNames.length),
				entryCount: toWholeNumber(metricNames.length),
				storageUsageBytes: 0,
				objectCount: toWholeNumber(metricNames.length),
			};
		}

		const [status, databaseList, collections, dbStats] = await Promise.all([
			ctx.db.admin().serverStatus(),
			ctx.db.admin().listDatabases(),
			ctx.db.listCollections().toArray(),
			ctx.db.stats(),
		]);
		return {
			ts: new Date().toISOString(),
			engine: 'MongoDB',
			activeConnections: toWholeNumber(status.connections?.current),
			databaseCount: toWholeNumber(databaseList.databases?.length),
			tableCount: toWholeNumber(collections.length),
			entryCount: toWholeNumber(dbStats.objects),
			storageUsageBytes: toRoundedNumber(dbStats.storageSize),
			objectCount: toWholeNumber(collections.length),
		};
	});
}
