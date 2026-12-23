import { readFileSync } from 'node:fs';

export function readSecret(): string {
  return 'KIT_ONLY_SERVER' + typeof readFileSync;
}
