/** The router registers these before the application's routes. @internal */
export const TRANSPORT_ROUTES = Object.freeze({
  rpc: '/crpc',
  upload: '/upload',
  sse: '/sse/:componentRouteId',
  websocket: '/ws/:id',
} as const);

export type TransportRouteName = keyof typeof TRANSPORT_ROUTES;

const PURPOSES: Readonly<Record<TransportRouteName, string>> = {
  rpc: 'RPC calls',
  upload: 'RPC calls with file uploads',
  sse: 'server-sent event streams',
  websocket: 'component WebSocket connections',
};

export interface ReservedTransportPath {
  path: string;
  /** `namespace` reserves the paths below `path/`, but not `path` itself. */
  match: 'exact' | 'namespace';
  route: string;
  purpose: string;
}

function reservation(name: TransportRouteName): ReservedTransportPath {
  const route = TRANSPORT_ROUTES[name];
  const segments = route.split('/');
  const dynamic = segments.findIndex(segment => segment.startsWith(':') || segment.includes('*'));
  return dynamic === -1
    ? { path: route, match: 'exact', route, purpose: PURPOSES[name] }
    : { path: segments.slice(0, dynamic).join('/'), match: 'namespace', route, purpose: PURPOSES[name] };
}

/** @internal */
export const RESERVED_TRANSPORT_PATHS: readonly ReservedTransportPath[] = Object.freeze(
  (Object.keys(TRANSPORT_ROUTES) as TransportRouteName[]).map(name => Object.freeze(reservation(name))),
);

/** @internal */
export function findReservedTransportPath(pattern: string): ReservedTransportPath | undefined {
  const path = pattern.length > 1 ? pattern.replace(/\/+$/, '') : pattern;
  const base = path.replace(/\/:[^/]+\?$/, '') || '/';
  return RESERVED_TRANSPORT_PATHS.find(reserved =>
    reserved.match === 'exact' ? path === reserved.path || base === reserved.path : path.startsWith(`${reserved.path}/`));
}

export function isTransportPath(pathname: string, ...names: TransportRouteName[]): boolean {
  const reservations = names.length
    ? RESERVED_TRANSPORT_PATHS.filter(reserved => names.some(name => TRANSPORT_ROUTES[name] === reserved.route))
    : RESERVED_TRANSPORT_PATHS;
  return reservations.some(reserved =>
    reserved.match === 'exact' ? pathname === reserved.path : pathname.startsWith(`${reserved.path}/`));
}

/** @internal */
export function transportPath(name: TransportRouteName, param?: string): string {
  const route: string = TRANSPORT_ROUTES[name];
  const index = route.indexOf('/:');
  if (index === -1) return route;
  if (param === undefined) throw new TypeError(`[Cossack] The ${name} transport path needs a parameter.`);
  return `${route.slice(0, index)}/${encodeURIComponent(param)}`;
}

/** @internal */
export const TRANSPORT_GUARD_PATH = 'cossack.transportGuardPath';

/** The page or layout file whose guards run for a server call or a connection. */
export function transportGuardPath(c: { get: (key: any) => unknown }): string | undefined {
  const value = c.get(TRANSPORT_GUARD_PATH);
  return typeof value === 'string' ? value : undefined;
}

/** @internal */
export const TRANSPORT_TARGET_PATH = 'cossack.transportTargetPath';

/** The file whose code runs. For a realtime component this is its registry ID, not a file. */
export function transportTargetPath(c: { get: (key: any) => unknown }): string | undefined {
  const value = c.get(TRANSPORT_TARGET_PATH);
  return typeof value === 'string' ? value : undefined;
}

/** @internal */
export const TRANSPORT_ACTION = 'cossack.transportAction';

/** The method that a server call names. The client sends it. */
export function transportAction(c: { get: (key: any) => unknown }): string | undefined {
  const value = c.get(TRANSPORT_ACTION);
  return typeof value === 'string' ? value : undefined;
}
