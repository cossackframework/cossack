import type { EnvironmentModuleNode, Plugin } from 'vite';

export interface HotModule {
  /** The source without the parts that can change in place. */
  signature: string;
  classes: string[];
}

export interface HotModuleApi { inspectHotModule(code: string, id: string): HotModule | null }

function rootImporters(modules: Iterable<EnvironmentModuleNode>, seen = new Set<EnvironmentModuleNode>()): EnvironmentModuleNode[] {
  return [...modules].flatMap(module => {
    if (seen.has(module)) return [];
    seen.add(module);
    return module.importers.size ? rootImporters(module.importers, seen) : [module];
  });
}

export function hotModuleCode(code: string, id: string, classes: readonly string[]): string {
  const replacements = classes.map(name => {
    const alias = new RegExp(`^let ${name.replaceAll('$', '\\$')} = (_[\\w$]+) = class\\b`, 'm').exec(code)?.[1];
    return `${name} = ${alias ? `${alias} = ` : ''}globalThis.__cossackHot?.(${JSON.stringify(id)}, ${JSON.stringify(name)}, ${name}) ?? ${name};`;
  });
  // `export default Name;` exports the value, and not later changes of the name.
  const live = code.replace(/^export default ([\w$]+);$/m, (statement, name) => classes.includes(name) ? `export { ${name} as default };` : statement);
  return `${live}\nif (import.meta.hot) {\n  ${replacements.join('\n  ')}\n  import.meta.hot.accept();\n}\n`;
}

/** Replaces changed templates and browser methods in open pages. Every other change reloads the page. */
export function cossackHotUpdates(): Plugin {
  const known = new Map<string, HotModule>();
  let api: HotModuleApi | undefined;
  return {
    name: 'cossack-hot-updates',
    apply: 'serve',
    enforce: 'post',
    configResolved(config) {
      if (config.server.hmr === false) return;
      api = config.plugins.find(plugin => plugin.name === 'cossack-security')?.api as HotModuleApi | undefined;
    },
    async transform(code, id) {
      const [file, query = ''] = id.split('?');
      if (this.environment.name !== 'client' || !api || /(?:^|&)(?:raw|url|worker)/.test(query)) return;
      const { readFile } = await import('node:fs/promises');
      const module = /\.m?ts$/.test(file) ? api.inspectHotModule(await readFile(file, 'utf8').catch(() => ''), file) : null;
      if (!module) { known.delete(file); return; }
      known.set(file, module);
      return { code: hotModuleCode(code, file, module.classes), map: null };
    },
    hotUpdate: {
      order: 'post',
      async handler({ file, modules, read, type }) {
        if (this.environment.name !== 'client' || !api || !modules.some(module => module.type === 'js')) return;
        const before = known.get(file);
        if (!before && modules.some(module => module.isSelfAccepting)) return;
        if (before && type === 'update' && api.inspectHotModule(await read(), file)?.signature === before.signature) return;
        return rootImporters(modules);
      },
    },
  };
}
