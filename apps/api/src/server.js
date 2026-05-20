import cors from 'cors';
import express from 'express';
import morgan from 'morgan';
import os from 'os';
import instancesRouter from './routes/instances.js';
import explorerRouter from './routes/explorer.js';
import { collectSystemMetrics } from './lib/metrics.js';

const app = express();
const port = Number(process.env.PORT || 4000);

function detectHostIp() {
	const forcedIp = String(process.env.DB_MANAGER_HOST_IP || '').trim();
	if (forcedIp) {
		return forcedIp;
	}

	function isDockerInternalIp(ip) {
		const value = String(ip || '').trim();
		if (!value) return true;
		if (value.startsWith('127.')) return true;
		if (value.startsWith('169.254.')) return true;
		if (value.startsWith('192.168.65.')) return true;
		const parts = value.split('.').map((part) => Number(part));
		if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
			return true;
		}
		// Docker bridges commonly live in 172.17.0.0/16 - 172.31.0.0/16
		if (parts[0] === 172 && parts[1] >= 17 && parts[1] <= 31) {
			return true;
		}
		return false;
	}

	const interfaces = os.networkInterfaces();
	for (const iface of Object.values(interfaces)) {
		for (const addr of iface || []) {
			if (
				addr?.family === 'IPv4' &&
				!addr.internal &&
				!isDockerInternalIp(addr.address)
			) {
				return addr.address;
			}
		}
	}
	return '127.0.0.1';
}

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(morgan('dev'));

app.get('/health', (_req, res) => {
	res.json({ ok: true, service: 'api', ts: new Date().toISOString() });
});

app.get('/api', (_req, res) => {
	res.json({
		ok: true,
		message: 'DB-Manager API',
		health: '/api/health',
		ts: new Date().toISOString(),
	});
});

app.get('/api/health', (_req, res) => {
	res.json({ ok: true, ts: new Date().toISOString() });
});

app.get('/api/runtime', (_req, res) => {
	res.json({
		hostIp: detectHostIp(),
		ts: new Date().toISOString(),
	});
});

app.get('/api/system/metrics', async (_req, res, next) => {
	try {
		const metrics = await collectSystemMetrics();
		res.json(metrics);
	} catch (error) {
		next(error);
	}
});

app.use('/api/instances', instancesRouter);
app.use('/api/explorer', explorerRouter);

app.use((error, _req, res, _next) => {
	console.error(error);
	res.status(error.statusCode || 500).json({
		error: error.message || 'Unknown error',
	});
});

app.listen(port, () => {
	console.log(`API running on http://localhost:${port}`);
});
