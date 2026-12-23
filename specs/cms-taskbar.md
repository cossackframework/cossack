# Taskbars

Signed-in users see a bar at the bottom of the site and of the dashboard. Code: `packages/cms/app/src/cms/taskbar.ts` (views), `site-taskbar.ts` (server), and the dashboard layout in `packages/dashboard/app/src/pages/dashboard/layout.ts`.

- The site layout owns the bar. Layouts keep their state across client navigation, so the bar is a `server$` resource that is built again on every navigation. A page describes itself with `c.set('cms.taskbar', { entry, seo })`.
- Visitors get no trace of it in the HTML.
- In edit mode only the first and last items stay, and the editor's controls take the space between them.
- Plugins add links, not markup. The slots are `site.taskbar` and `dashboard.taskbar` in the manifest's `ui.slots`. The filter `cms.dashboard.taskbar` adds items too.
- `/` is a subclass of the catch-all's page with its own `@Page`, because the build reads each page file's decorator. So a static front page is edited like any entry.
- The dashboard's status items come from `dashboardStatus(c)` in `dashboard/access.ts`. The CMS replaces that file, and the plain dashboard returns nothing.
- Help and Screen options are popovers that a screen renders with `screenHelp()` and `screenOptions()` from `dashboard/page.ts`. The bar's buttons show only when the screen has one.
- Screen options are kept in a cookie per collection, so they are per browser, are there at SSR and need no schema.
