import cors from 'cors';
import express from 'express';
import morgan from 'morgan';
import os from 'os';
import {
	createPasswordDigest,
	createSessionToken,
	hashSessionToken,
	normalizeConnectionHost,
	readBearerToken,
	verifyPassword,
} from './lib/auth.js';
import { getAppSettings, saveAppSettings } from './lib/store.js';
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

app.get('/api/setup/status', async (req, res, next) => {
	try {
		const settings = await getAppSettings();
		const token = readBearerToken(req.get('authorization'));
		const authenticated =
			Boolean(token) &&
			Boolean(settings.authTokenHash) &&
			hashSessionToken(token) === settings.authTokenHash;
		res.json({
			setupComplete: settings.setupComplete,
			authenticated,
			connectionHost: settings.connectionHost || detectHostIp(),
		});
	} catch (error) {
		next(error);
	}
});

app.post('/api/setup', async (req, res, next) => {
	try {
		const settings = await getAppSettings();
		if (settings.setupComplete) {
			return res
				.status(409)
				.json({ error: 'Initial setup has already been completed.' });
		}

		const password = String(req.body?.password || '');
		const connectionHost = normalizeConnectionHost(req.body?.connectionHost);
		if (password.length < 8) {
			return res
				.status(400)
				.json({ error: 'Password must be at least 8 characters long.' });
		}
		if (!connectionHost) {
			return res
				.status(400)
				.json({ error: 'A valid server IP or FQDN is required.' });
		}

		const digest = await createPasswordDigest(password);
		const token = createSessionToken();
		const now = new Date().toISOString();
		await saveAppSettings({
			setupComplete: true,
			passwordSalt: digest.salt,
			passwordHash: digest.hash,
			authTokenHash: hashSessionToken(token),
			connectionHost,
			createdAt: now,
			updatedAt: now,
		});

		res.status(201).json({ ok: true, token, connectionHost });
	} catch (error) {
		next(error);
	}
});

app.post('/api/auth/login', async (req, res, next) => {
	try {
		const settings = await getAppSettings();
		if (!settings.setupComplete) {
			return res
				.status(403)
				.json({ error: 'Initial setup must be completed first.' });
		}

		const password = String(req.body?.password || '');
		const valid = await verifyPassword(
			password,
			settings.passwordSalt,
			settings.passwordHash,
		);
		if (!valid) {
			return res.status(401).json({ error: 'Invalid password.' });
		}

		const token = createSessionToken();
		await saveAppSettings({
			...settings,
			authTokenHash: hashSessionToken(token),
			updatedAt: new Date().toISOString(),
		});

		res.json({
			ok: true,
			token,
			connectionHost: settings.connectionHost || detectHostIp(),
		});
	} catch (error) {
		next(error);
	}
});

app.use('/api', async (req, res, next) => {
	try {
		const publicPaths = new Set(['/setup/status', '/setup', '/auth/login']);
		if (publicPaths.has(req.path)) {
			return next();
		}

		const settings = await getAppSettings();
		if (!settings.setupComplete) {
			return res
				.status(403)
				.json({ error: 'Initial setup is required before using the API.' });
		}

		const token = readBearerToken(req.get('authorization'));
		if (!token) {
			return res.status(401).json({ error: 'Authentication required.' });
		}

		const tokenHash = hashSessionToken(token);
		if (!settings.authTokenHash || tokenHash !== settings.authTokenHash) {
			return res.status(401).json({ error: 'Invalid or expired session.' });
		}

		req.appAuth = {
			connectionHost: settings.connectionHost || detectHostIp(),
		};
		return next();
	} catch (error) {
		return next(error);
	}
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

app.get('/api/auth/session', (_req, res) => {
	res.json({ ok: true });
});

app.post('/api/auth/password', async (req, res, next) => {
	try {
		const settings = await getAppSettings();
		if (!settings.setupComplete) {
			return res
				.status(403)
				.json({ error: 'Initial setup must be completed first.' });
		}

		const currentPassword = String(req.body?.currentPassword || '');
		const newPassword = String(req.body?.newPassword || '');
		if (newPassword.length < 8) {
			return res
				.status(400)
				.json({ error: 'New password must be at least 8 characters long.' });
		}

		const valid = await verifyPassword(
			currentPassword,
			settings.passwordSalt,
			settings.passwordHash,
		);
		if (!valid) {
			return res.status(401).json({ error: 'Current password is incorrect.' });
		}

		const digest = await createPasswordDigest(newPassword);
		const token = createSessionToken();
		await saveAppSettings({
			...settings,
			passwordSalt: digest.salt,
			passwordHash: digest.hash,
			authTokenHash: hashSessionToken(token),
			updatedAt: new Date().toISOString(),
		});

		res.json({ ok: true, token });
	} catch (error) {
		next(error);
	}
});

app.get('/api/runtime', (req, res) => {
	res.json({
		hostIp: req.appAuth?.connectionHost || detectHostIp(),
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
