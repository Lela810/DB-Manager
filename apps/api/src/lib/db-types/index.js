import { normalizeType } from '../connectors.js';
import mariadb from './mariadb.js';
import postgres from './postgres.js';
import mongodb from './mongodb.js';

const dbTypeModules = {
	mariadb,
	postgres,
	mongodb,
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
