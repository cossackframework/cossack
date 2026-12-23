export const MAX_INSPECTION_RESULT_BYTES = 4 * 1024 * 1024;

export function encodeInspectionResult(value, limit = MAX_INSPECTION_RESULT_BYTES) {
  const json = JSON.stringify(value);
  if (typeof json !== 'string') return { kind: 'invalid' };
  if (Buffer.byteLength(json) > limit) return { kind: 'too-large' };
  return { kind: 'result', json };
}

export function decodeInspectionResult(message, limit = MAX_INSPECTION_RESULT_BYTES) {
  if (message?.kind === 'too-large') return { error: 'COSSACK_MCP_RESULT_TOO_LARGE' };
  if (message?.kind !== 'result' || typeof message.json !== 'string') return { error: 'COSSACK_INSPECTION_FAILED' };
  // UTF-8 needs at most three bytes for each UTF-16 unit.
  if (message.json.length * 3 > limit && Buffer.byteLength(message.json) > limit) return { error: 'COSSACK_MCP_RESULT_TOO_LARGE' };
  try {
    return { value: JSON.parse(message.json) };
  } catch {
    return { error: 'COSSACK_INSPECTION_FAILED' };
  }
}
