/**
 * `@diorama/schema`: strict schemas for every JSON file Diorama reads, and the one error shape they share (D-19). An
 * unknown field or a wrong type is an error `{ code, path, hint }`; `parseJson` and `validate` never throw. It imports
 * only zod, so any package or app may use it.
 */

export * from './issues.js';
export * from './config.js';
export * from './atlas.js';
export * from './files.js';
export * from './viewer.js';
export * from './server.js';
export * from './render.js';
export * from './direction.js';
export * from './style-lock.js';
export * from './rule.js';
export * from './finding.js';
export * from './calibration.js';
