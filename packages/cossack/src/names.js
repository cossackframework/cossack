const SEG_SPLIT = /[/\\]+/;

export function parseName(raw) {
  if (raw == null) return { segments: [], leaf: '', name: '', ext: '' };
  const normalized = String(raw).replace(/\\/g, '/');
  const segments = normalized.split(SEG_SPLIT).filter(Boolean);
  const leafWithExt = segments.length ? segments[segments.length - 1] : normalized;
  const extMatch = leafWithExt.match(/(\.[a-z0-9]+)$/i);
  const ext = extMatch ? extMatch[1] : '';
  const leaf = ext ? leafWithExt.slice(0, -ext.length) : leafWithExt;
  const pathSegments = segments.slice(0, -1).map(toKebab);
  return {
    segments: pathSegments,
    leaf,
    name: leaf,
    ext: ext.toLowerCase(),
    hasLeadingSlash: normalized.startsWith('/'),
  };
}

export function toKebab(s) {
  return String(s || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[_\s]+/g, '-')
    .replace(/-+/g, '-')
    .toLowerCase()
    .replace(/^-|-$/g, '');
}

export function toPascal(s) {
  return String(s || '')
    .split(/[-_\s/.]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('');
}

export function toTitle(s) {
  return String(s || '')
    .split(/[-_\s/.]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

export function toCamel(s) {
  const p = toPascal(s);
  return p ? p.charAt(0).toLowerCase() + p.slice(1) : p;
}

export function resolvePageTarget(raw, { defaultExt = '.ts', noIndex = false } = {}) {
  const parsed = parseName(raw);
  const ext = parsed.ext || defaultExt;
  const leafDir = toKebab(parsed.leaf) || 'page';
  const pascal = toPascal(parsed.leaf || 'page');
  if (noIndex) {
    const dir = ['src/pages', ...parsed.segments].join('/');
    return {
      dir,
      file: leafDir,
      full: ['src/pages', ...parsed.segments, leafDir].join('/'),
      ext,
      className: `${pascal}Page`,
      pascal,
      kebab: toKebab(parsed.leaf),
    };
  }
  const dir = ['src/pages', ...parsed.segments, leafDir].join('/');
  return {
    dir,
    file: 'index',
    full: `${dir}/index`,
    ext,
    className: `${pascal}Page`,
    pascal,
    kebab: toKebab(parsed.leaf),
  };
}

export function resolveFileTarget(raw, baseDir, { suffix = '', pascal = true } = {}) {
  const parsed = parseName(raw);
  const ext = parsed.ext || '.ts';
  const leaf = parsed.leaf;
  const fileName = pascal ? `${toPascal(leaf)}${suffix}` : `${toKebab(leaf)}${suffix}`;
  const dir = ['src', baseDir, ...parsed.segments].filter(Boolean).join('/');
  const full = `${dir}/${fileName}`;
  return {
    dir,
    file: fileName,
    full,
    ext,
    pascal: toPascal(leaf),
    camel: toCamel(leaf),
    kebab: toKebab(leaf),
  };
}

export function migrationTimestamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}_${pad(d.getUTCMonth() + 1)}_${pad(d.getUTCDate())}` +
    `_${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
  );
}

export function resolveMigrationTarget(raw, timestamp = migrationTimestamp()) {
  const parsed = parseName(raw);
  const snake = toKebab(parsed.leaf || 'migration').replace(/-/g, '_');
  const dir = ['src', 'migrations', ...parsed.segments].filter(Boolean).join('/');
  const fileName = `${timestamp}_${snake}.ts`;
  return {
    dir,
    file: fileName,
    full: `${dir}/${fileName}`,
    ext: '.ts',
    kebab: snake,
    timestamp,
  };
}
