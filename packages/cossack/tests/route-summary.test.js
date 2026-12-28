import { expect, it } from 'vitest';
import { summarizeRoutes } from '../src/route-summary.js';

it('lists the routes of the project first, and leaves out what is empty', () => {
  const page = { kind: 'page', transport: 'http', ssg: false, layouts: [], services: [], serverMethods: [], members: [{ name: 'render' }] };
  const summary = summarizeRoutes({
    pages: [
      { ...page, route: '/dashboard', filePath: '/src/pages/dashboard/index.ts', package: '@cossackframework/dashboard', serverMethods: [{ name: 'save', line: 4 }] },
      { ...page, route: '/', filePath: '/src/pages/index.ts', ssg: true },
      { ...page, route: '/api/notes', kind: 'api', filePath: '/src/pages/api/notes.ts', apiContracts: { methods: [{ method: 'POST', declaration: 'defineApi' }] } },
    ],
    layouts: [{ filePath: '/src/pages/layout.ts', services: ['Session'], members: [] }],
    runtime: { name: 'node', bindings: [] },
  });
  expect(summary).toEqual({
    routes: [
      { route: '/', kind: 'page', filePath: '/src/pages/index.ts', transport: 'http', ssg: true },
      { route: '/api/notes', kind: 'api', filePath: '/src/pages/api/notes.ts', methods: ['POST'] },
      { route: '/dashboard', kind: 'page', filePath: '/src/pages/dashboard/index.ts', package: '@cossackframework/dashboard', transport: 'http', serverMethods: ['save'] },
    ],
    layouts: [{ filePath: '/src/pages/layout.ts', services: ['Session'] }],
    runtime: { name: 'node' },
  });
});
