export function extractImageCalls(source) {
  const results = [];
  if (!source || typeof source !== 'string') return results;

  const needle = /(^|[^\w$])Image\s*\(\s*\{/g;
  let m;
  while ((m = needle.exec(source)) !== null) {
    const openIdx = source.indexOf('{', m.index + m[0].length - 1);
    if (openIdx === -1) continue;

    const slice = balanceBraces(source, openIdx);
    if (!slice) continue;

    const props = parseProps(slice);
    if (props && (props.src || props.width || props.height)) {
      results.push(props);
    }
  }
  return results;
}

function balanceBraces(source, start) {
  let depth = 0;
  let i = start;
  let quote = null;
  while (i < source.length) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      i++;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
    i++;
  }
  return null;
}

function parseProps(objLiteral) {
  const props = {};
  const srcMatch = objLiteral.match(/\bsrc\s*:\s*(['"`])(.*?)\1/);
  if (srcMatch) props.src = srcMatch[2];
  const widthMatch = objLiteral.match(/\bwidth\s*:\s*(\d+)/);
  if (widthMatch) props.width = Number(widthMatch[1]);
  const heightMatch = objLiteral.match(/\bheight\s*:\s*(\d+)/);
  if (heightMatch) props.height = Number(heightMatch[1]);
  const qualityMatch = objLiteral.match(/\bquality\s*:\s*(\d+)/);
  if (qualityMatch) props.quality = Number(qualityMatch[1]);
  const formatMatch = objLiteral.match(/\bformat\s*:\s*['"](\w+)['"]/);
  if (formatMatch) props.format = formatMatch[1];
  return props;
}

export function isLocalSource(src) {
  if (!src || typeof src !== 'string') return false;
  if (/^https?:\/\//i.test(src)) return false;
  if (/^data:/i.test(src)) return false;
  if (/^\/cdn-cgi\//i.test(src)) return false;
  return true;
}

export function resolveOutputPath(src, width, height, format) {
  const ext = format || 'webp';
  const slashIdx = src.lastIndexOf('/');
  const leadingSlash = src.startsWith('/');
  const dir = slashIdx > 0 ? src.slice(0, slashIdx) : '';
  const file = slashIdx >= 0 ? src.slice(slashIdx + 1) : src;
  const dotIdx = file.lastIndexOf('.');
  const base = dotIdx > 0 ? file.slice(0, dotIdx) : file;
  const size = height ? `${width}x${height}` : `${width}`;
  const name = `${base}-${size}.${ext}`;
  const joined = dir ? `${dir}/${name}` : name;
  return leadingSlash && !joined.startsWith('/') ? `/${joined}` : joined;
}
