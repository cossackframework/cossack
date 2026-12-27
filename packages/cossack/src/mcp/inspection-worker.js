import { readDevelopmentTraces } from '@cossackframework/framework/development-traces';
import { readTestResults } from '../test-results-service.js';
import { documentation } from '../documentation-service.js';
import { explainCode } from '../docs-library.js';
import { readDatabaseSchema } from '../database-schema.js';
import { callApp } from '../app-client.js';
import { devLogs } from '../commands/logs.js';
import { checkProject } from '../check-service.js';
import { parentPort, workerData } from 'node:worker_threads';
import { inspectProject } from '../inspection-service.js';
import { diagnosticCode, diagnosticMessage } from '../output.js';
import { encodeInspectionResult } from './inspection-result.js';

// The runner reuses this worker, so read project files again on every call.
const environment = { ...process.env };
function restoreEnvironment() {
  for (const name of Object.keys(process.env)) if (!Object.hasOwn(environment, name)) delete process.env[name];
  Object.assign(process.env, environment);
}

function operate(root, input) {
  if (input.operation === 'traces') return readDevelopmentTraces(root, input);
  if (input.operation === 'test-results') return readTestResults(root, input);
  if (input.operation === 'documentation') return documentation(root, input);
  if (input.operation === 'explain') return explainCode(root, input.code).then(data => ({ ok: true, data, diagnostics: [] }));
  if (input.operation === 'call') return callApp(root, input);
  if (input.operation === 'logs') return devLogs(root, input);
  if (input.operation === 'database') return readDatabaseSchema(root, input);
  if (input.operation === 'check') return checkProject(root, input);
  return inspectProject(root, input);
}

parentPort.on('message', async ({ input }) => {
  restoreEnvironment();
  try {
    parentPort.postMessage(encodeInspectionResult(await operate(workerData.root, input)));
  } catch (error) {
    const code = diagnosticCode(error, 'COSSACK_INSPECTION_FAILED');
    parentPort.postMessage({ ...encodeInspectionResult({ ok: false, data: null,
      diagnostics: [{ code, severity: 'error', message: diagnosticMessage(error, code) }] }), recycle: true });
  }
});
