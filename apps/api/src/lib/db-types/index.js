import { normalizeType } from '../connectors.js';
import mariadb from './mariadb.js';
import mysql from './mysql.js';
import postgres from './postgres.js';
import mongodb from './mongodb.js';
import influxdb from './influxdb.js';
import prometheus from './prometheus.js';

const dbTypeModules = {
	mariadb,
	mysql,
	postgres,
	mongodb,
	influxdb,
	prometheus,
};

export function getDbTypeModule(instanceOrType) {
	const type = normalizeType(
		typeof instanceOrType === 'string' ? instanceOrType : instanceOrType?.type,
	);
	const module = dbTypeModules[type];
	if (!module) {
		throw new Error('Unsupported database type.');
	}
	return module;
}
