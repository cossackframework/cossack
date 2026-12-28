const short = value => Object.fromEntries(Object.entries(value).filter(([, entry]) =>
  entry !== undefined && entry !== null && entry !== false && !(Array.isArray(entry) && entry.length === 0)));

/** The short form of the route model. The routes of the project come before those of packages. */
export function summarizeRoutes({ pages, layouts, runtime }) {
  return {
    routes: [...pages].sort((a, b) => Boolean(a.package) - Boolean(b.package)).map(page => short({
      route: page.route, kind: page.kind, filePath: page.filePath, package: page.package,
      transport: page.kind === 'api' ? null : page.transport, ssg: page.ssg,
      methods: page.apiContracts?.methods?.map(({ method }) => method),
      serverMethods: page.serverMethods?.map(({ name, resource }) => resource ?? name),
      layouts: page.layouts, services: page.services,
    })),
    layouts: layouts.map(layout => short({ filePath: layout.filePath, package: layout.package, services: layout.services })),
    runtime: short({ name: runtime.name, mode: runtime.mode }),
  };
}

export function routeDetails({ pages, layouts, scaffold, runtime }) {
  return { routes: pages, layouts, scaffold, runtime };
}
