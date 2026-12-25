import type { Plugin } from 'vite';
import { inspectSchedules, SchedulePreflightError } from './schedules-inspection.js';
export function cossackSchedules(): Plugin {
    return { name: 'cossack-schedules', enforce: 'pre', async configResolved(config) {
        const result = await inspectSchedules(config.root, config.mode);
        if (result.diagnostics.length) throw new SchedulePreflightError(result.diagnostics[0]!.code);
    } };
}
