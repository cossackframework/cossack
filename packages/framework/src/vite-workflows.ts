import type { Plugin } from 'vite';
import { inspectWorkflows, WorkflowPreflightError } from './workflows-inspection.js';
export function cossackWorkflows(): Plugin {
    return { name: 'cossack-workflows', enforce: 'pre', async configResolved(config) {
        const result = await inspectWorkflows(config.root, config.mode);
        if (result.diagnostics.length) throw new WorkflowPreflightError(result.diagnostics[0]!.code);
    } };
}
