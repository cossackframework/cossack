---
title: Desktop
description: Package a shared Cossack application with Electron.
---

# Desktop applications

Cossack Desktop adds Electron to a Cloudflare or Node.js web project.
Run `cossack add desktop`. Electron runs on Node.js and uses the same page tree
as the web application.

## When to use Desktop

Use Desktop when the application needs the user's computer. Examples are local
files, native menus, a tray icon, native notifications, and a server that runs
without a network. The application keeps one set of pages and server methods
for the web and for Desktop.

Desktop has the footprint of an Electron application, because it ships Chromium
and Node.js. The example in `examples/desktop-counter` builds an 88 MB DEB that
uses 318 MB on disk. In our Linux test without a GPU, it used about 300 MB of
memory and started in less than one second.

If the application needs only its own window and an icon, do not add Desktop.
Add a web app manifest to the web application, and the user can install it from
the browser. This adds no runtime. See
[Customizing the HTML template](./customizing-html-template.md) for the
manifest link.

If the application needs the memory use and speed of a native client, Desktop
cannot give that result, because every Cossack page is HTML. Build the native
client as a separate program in a native toolkit, and connect it to the
application through [API routes](./api-routes.md).

## Scope

The scope of the Desktop package is fixed. The package gets fixes, security
updates and new Electron versions. It gets no new native features and no second
runtime. For a native capability that the package does not wrap, call the
Electron API directly. The package exports `app`, `BrowserWindow`, `dialog`,
`Menu`, `Tray`, `Notification`, `nativeImage` and `shell`.

Electron stays as the runtime. A Desktop application runs its server code in
the application, so it must ship a JavaScript runtime. In November 2026 we
compared Electron with a Tauri shell that runs the server in a Node.js sidecar
(a second process). Both ran the example application on Linux. The Tauri build
used 8% to 28% more memory and started 1.6 to 2.2 times slower. Only its
download was smaller: about 30 MB by our estimate.

## Runtime

Desktop requests use the private `cossack://app` origin for assets, SSR, and
RPC. `@Page({ transport: 'http' })` is required. Native APIs stay in
the main process and are available to server methods through
`this.env.COSSACK_DESKTOP`. The framework does not create a preload or a generic renderer IPC API.

Desktop serves only Vite's hashed build output under `/assets/` before the
application. Every other file, including files from `public/`, passes global
and page policies first. A missing file reaches the framework's 404 handling.
`pnpm desktop:dev` applies the same policies to `public/` files, but Vite
answers its client and source modules first. See
[Desktop static files](./adapters.md#desktop-static-files).

Windows may copy to the clipboard and go fullscreen. They get no other
Chromium permissions (camera and microphone, location, notifications, opening
other apps' links and the rest) unless `createDesktopApp({ permissions: [...] })`
names them, for example `['notifications']`. Permissions apply only to the
app's own windows on `cossack://app` pages.

Use `pnpm desktop:dev`, `pnpm desktop:package`, and `pnpm desktop:make`.
Development runs Vite inside Electron and retains the private origin. Source
edits reload managed windows. Changes to the native bootstrap, the Vite
configuration, or the root `.env*` files restart Electron. The bootstrap exports
`frameworkApp`, `env`, and `startDesktop(factory)`.
Development gives the application only the bindings it declares: the `env`
passed to `createDesktopApp()` and the bootstrap's `env` export. Host process
variables and root `.env*` values are not added automatically. To build
bindings from those variables, export
`createEnv(variables)` from the bootstrap, as the Node entry does. Development
calls it with the `.env*` values for the `desktop` mode and the process
variables, and uses its result in place of the `env` export.
Generated projects export a `createEnv` that passes every variable through,
and build `env` from it only in production. Narrow it to the variables the
application needs.
Enable `developmentTraces: true` in `cossackPages()` (`cossackApp({ pages: { developmentTraces: true } })`) for the shared
[inspector and CLI/MCP trace readers](./development-traces.md).
Electron Forge creates the host installer only: DEB on Linux, MSI on Windows,
and DMG on macOS. See the package [guide](../packages/desktop/docs/guide.md).

On GNOME Wayland, generated DEB launchers use XWayland for tray
registration. Unpacked Forge output bypasses the launcher. To test unpacked
output, pass `--no-sandbox --ozone-platform=x11`. Installed DEBs do not need the
testing-only sandbox fallback.

`desktop.mainWindow` always returns the current main window. If the main
window closes while another managed window is open, that window becomes the
main window. If no managed window is open, macOS activation, a second instance,
or `desktop.show()` creates a new main window. `desktop.shell` is one stable
object. Its `window`, `show()`, `hide()`, `focus()` and `setOverlayIcon()`
always target the current main window, so a saved reference keeps working.
Read `desktop.mainWindow` when you need it. Do not store it in a variable for
later use. A close policy from `configureDesktopClose()` applies to one window,
so configure it again for a replacement window.

Use `configureDesktopClose()` to choose `quit`, `hide-to-tray`, or
`confirm-quit`. Generated apps start with `quit`. Linux tray activation depends
on the desktop host, so test `confirm-quit` on the target OS. Use
`hide-to-tray` only after a tray exists and works on the target OS.

Desktop requests use Electron's native request initiator and managed window identity.
Foreign and opaque origins are rejected even when Chromium omits `Origin`.
Only verified local requests receive the internal HTTPS origin used by framework
RPC checks. Query parameters and referrers do not select a native window.
This requires Electron 43.7 or later in the 43.x series, or 44.4 or later.
Older runtimes fail at startup. See Electron's
[WebRequest documentation](https://www.electronjs.org/docs/latest/api/web-request).

Cossack owns the persistent `persist:cossack.<identifier>` Electron session and
its `onBeforeSendHeaders` hook. Do not replace that hook or register the private
protocol yourself. App hooks on the default session remain independent. Managed
windows share the private session. Cookies and browser storage from the old
default session are not migrated. App files under `app.getPath('userData')` keep
their existing paths.

Forge packages include only `package.json`, `dist/client`, `dist/desktop` and
`desktop-assets`. Put required native assets in `desktop-assets`. Project files,
web-server output and local environment files stay outside the package. If you
customize Forge, preserve this boundary.

Run `pnpm test:desktop` from the repository root on Linux, after
`pnpm install`. The script builds the packages it needs, installs local package
tarballs into a generated Desktop application and launches Electron under
`xvfb-run`. It tests RPC, window ownership and persistence, and static-file
policies. It inspects ASAR contents, runs a relocated package, constructs a DEB,
and restarts `desktop:dev` after `.env`, Vite configuration and bootstrap
changes. It requires `Xvfb` and `xvfb-run` (the `xvfb` package on Debian and
Ubuntu), `dpkg-deb` and `fakeroot` on `PATH`. The generated application
installs its dependencies and Electron, so the script needs registry access or
warm pnpm and Electron caches. CI does not run it. This gate uses an
uninstalled test executable and does not prove installed sandbox permissions,
menu/tray behavior, notifications, Windows/macOS installers or signing. Those
remain native-host release checks.
