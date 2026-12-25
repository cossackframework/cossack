import module from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';

// Vite does this for its own thread. It must come before TypeScript loads.
module.enableCompileCache?.();
const { createTemplateChecker } = await import('./template-check.js');

const checker = createTemplateChecker(workerData.root);
module.flushCompileCache?.();

parentPort.on('message', ({ id, files = [] }) => {
  try {
    for (const file of files) checker.update(file);
    parentPort.postMessage({ id, diagnostics: checker.check() });
  } catch (error) {
    parentPort.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
