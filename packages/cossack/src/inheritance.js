import fs from 'node:fs/promises';
import path from 'node:path';

async function parseModule(source) {
  const { parseSync } = await import('vite');
  const result = parseSync('inheritance.ts', source);
  if (result.errors?.length) throw new Error('Unparseable base');
  return result.program;
}

async function moduleFile(from, specifier) {
  if (typeof specifier !== 'string' || !specifier.startsWith('.')) {
    throw Object.assign(new Error('Non-relative base'), { package: /^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*/.exec(specifier)?.[0] });
  }
  const target = path.resolve(path.dirname(from), specifier);
  const candidates = /\.(?:mts|ts)$/.test(target) ? [target]
    : target.endsWith('.mjs') ? [target.slice(0, -4) + '.mts']
      : target.endsWith('.js') ? [target.slice(0, -3) + '.ts']
        : path.extname(target) ? []
          : [target + '.ts', target + '.mts', path.join(target, 'index.ts'), path.join(target, 'index.mts')];
  const matches = [];
  for (const candidate of candidates) {
    try { if ((await fs.stat(candidate)).isFile()) matches.push(candidate); } catch { }
  }
  if (matches.length === 1) return matches[0];
  throw new Error('Missing or ambiguous base source');
}

/** The module that a page such as `export { default } from '../other'` stands for. */
export async function followDefaultExport(source, absolute) {
  const visited = new Set([absolute]);
  for (;;) {
    const statement = (await parseModule(source)).body.find(item => item.type === 'ExportNamedDeclaration' && item.source
      && item.specifiers.some(entry => (entry.exported?.name ?? entry.exported?.value) === 'default' && (entry.local?.name ?? entry.local?.value) === 'default'));
    if (!statement) return { source, absolute };
    absolute = await moduleFile(absolute, statement.source.value);
    if (visited.has(absolute)) throw new Error('Cyclic exports');
    visited.add(absolute);
    source = await fs.readFile(absolute, 'utf8');
  }
}

export async function resolveImportedInheritance(code, compilerId, displayFile, facts) {
  if (facts.inheritance?.status !== 'unresolved' || !facts.inheritance.bases.length) return facts;
  const { inspectCompilerMethods } = await import('@cossackframework/framework/vite-security-plugin');
  const visited = new Set();
  const declarations = [...facts.inheritedDeclarations];
  const names = facts.inheritance.bases.slice(0, -1);
  const root = compilerId.endsWith(displayFile) ? compilerId.slice(0, -displayFile.length) : path.dirname(compilerId);
  const display = file => '/' + path.relative(root, file).split(path.sep).join('/');
  async function imported(source, file, local) {
    const statement = (await parseModule(source)).body.find(s => s.type === 'ImportDeclaration' && s.specifiers.some(p => p.local?.name === local));
    if (!statement) throw new Error('Unresolved base name');
    const specifier = statement.specifiers.find(p => p.local?.name === local);
    const exported = specifier.type === 'ImportDefaultSpecifier' ? 'default' : specifier.imported?.name ?? specifier.imported?.value;
    if (!exported) throw new Error('Unsupported namespace base');
    return exportedClass(await moduleFile(file, statement.source.value), exported);
  }
  async function exportedClass(file, exported) {
    const key = `${file}#${exported}`;
    if (visited.has(key)) throw new Error('Cyclic inheritance or exports');
    visited.add(key);
    const source = await fs.readFile(file, 'utf8');
    const program = await parseModule(source);
    let local;
    for (const statement of program.body) {
      if (statement.type === 'ExportDefaultDeclaration' && exported === 'default') {
        local = statement.declaration.id?.name ?? statement.declaration.name ?? 'Anonymous';
      }
      if (statement.type !== 'ExportNamedDeclaration') continue;
      if (statement.declaration?.id?.name === exported) local = exported;
      const alias = statement.specifiers?.find(p => (p.exported?.name ?? p.exported?.value) === exported);
      if (alias) {
        const name = alias.local?.name ?? alias.local?.value;
        if (statement.source) return exportedClass(await moduleFile(file, statement.source.value), name);
        local = name;
      }
    }
    if (!local) throw new Error('Missing explicit class export');
    const result = inspectCompilerMethods(source, file);
    if (result.diagnostics.length) throw new Error('Unsupported base metadata');
    const cls = result.classes.find(c => c.name === local);
    if (!cls) return imported(source, file, local);
    const append = base => {
      declarations.push({ className: base.name, source: display(file), members: base.members, membersComplete: base.membersComplete, methods: base.methods.map(m => ({ ...m, source: { ...m.source, file: display(file) } })) });
      names.push(base.name);
    };
    append(cls);
    for (const name of cls.inheritance.bases) {
      const base = result.classes.find(c => c.name === name);
      if (base) append(base);
    }
    if (cls.inheritance.status === 'resolved') return;
    const unresolved = cls.inheritance.bases.at(-1);
    if (!unresolved || result.classes.some(c => c.name === unresolved)) throw new Error('Unresolved local chain');
    await imported(source, file, unresolved);
  }
  try {
    await imported(code, compilerId, facts.inheritance.bases.at(-1));
    return { ...facts, inheritance: { status: 'resolved', bases: names }, inheritedDeclarations: declarations };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ...facts, inheritance: { ...facts.inheritance, reason, ...(error?.package ? { package: error.package } : {}) }, inheritedDeclarations: declarations };
  }
}
