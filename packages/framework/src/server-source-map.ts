const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function vlq(value: number): string {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1, text = '';
  do {
    const digit = rest & 31;
    rest >>>= 5;
    text += DIGITS[rest ? digit | 32 : digit];
  } while (rest);
  return text;
}

/** Code that the build moved: the text after `marker` in the output is the source from `offset` to `end`. */
export interface MovedCode { marker: string; offset: number; end: number }

/** Maps the output of a transform that keeps source lines, adds lines, and moves the given parts. */
export function lineSourceMap(id: string, source: string, output: string, moved: MovedCode[] = []) {
  const from = source.split('\n'), to = output.split('\n');
  const target = new Array<{ line: number; shift: number } | undefined>(to.length);
  for (const { marker, offset, end } of moved) {
    const at = output.indexOf(marker);
    if (at < 0) continue;
    const start = output.slice(0, at + marker.length).split('\n').length - 1;
    const before = source.slice(0, offset);
    const line = before.split('\n').length - 1;
    const outputColumn = at + marker.length - (output.lastIndexOf('\n', at + marker.length - 1) + 1);
    const lines = source.slice(offset, end).split('\n').length;
    for (let index = 0; index < lines && start + index < to.length; index++) {
      target[start + index] = { line: line + index, shift: index ? 0 : offset - (before.lastIndexOf('\n') + 1) - outputColumn };
    }
  }
  let next = 0;
  for (let index = 0; index < to.length; index++) {
    if (target[index] || !to[index]!.trim()) continue;
    const found = from.indexOf(to[index]!, next);
    if (found < 0) continue;
    target[index] = { line: found, shift: 0 };
    next = found + 1;
  }
  let lastLine = 0, lastColumn = 0, previous = 0;
  const mappings = to.map((text, index) => {
    const place = target[index] ?? { line: previous, shift: 0 };
    previous = place.line;
    const length = from[place.line]!.length;
    let outputColumn = 0;
    const segments: string[] = [];
    for (const word of text.matchAll(/\w+|[^\w\s]|^/g)) {
      const column = target[index] ? Math.min(Math.max(word.index + place.shift, 0), length) : 0;
      segments.push(vlq(word.index - outputColumn) + vlq(0) + vlq(place.line - lastLine) + vlq(column - lastColumn));
      outputColumn = word.index; lastLine = place.line; lastColumn = column;
      if (!target[index]) break;
    }
    return segments.join(',');
  }).join(';');
  const file = id.split('?')[0]!;
  return { version: 3 as const, file, sources: [file], sourcesContent: [source], names: [] as string[], mappings };
}
