import path from 'node:path';
import {
  checkStaticAssetNamespace, discoverRouteFacts,
  type StaticAssetNamespaceDiagnostic, type StaticAssetNamespaceOptions, type StaticAssetRouteFact,
} from './static-asset-routing.js';
import { findReservedTransportPath } from './transport-routes.js';

export interface TransportRouteDiagnostic {
  code: 'COSSACK_TRANSPORT_ROUTE_RESERVED';
  message: string;
  file: string;
  reservedPath: string;
}

export type ReservedPathDiagnostic = StaticAssetNamespaceDiagnostic | TransportRouteDiagnostic;

export interface TransportRouteNamespaceOptions {
  routes?: readonly StaticAssetRouteFact[];
  includeMarkdown?: boolean;
}

export function checkTransportRouteNamespace(root: string, options: TransportRouteNamespaceOptions = {}): TransportRouteDiagnostic[] {
  const diagnostics: TransportRouteDiagnostic[] = [];
  for (const route of options.routes ?? discoverRouteFacts(root, options.includeMarkdown ?? true)) {
    if (route.addressable === false) continue;
    const reserved = findReservedTransportPath(route.pattern);
    if (!reserved) continue;
    const source = route.filePath.replace(/^\/+/, '');
    const reservedPath = reserved.match === 'exact' ? reserved.path : `${reserved.path}/`;
    const location = reserved.match === 'exact'
      ? `${reservedPath}, which is reserved for framework ${reserved.purpose}`
      : `${route.pattern}, inside the ${reservedPath} namespace reserved for framework ${reserved.purpose}`;
    diagnostics.push({ code: 'COSSACK_TRANSPORT_ROUTE_RESERVED', file: path.join(root, source), reservedPath,
      message: `${source} resolves to ${location}. The router registers ${reserved.route} before application routes, ` +
        'so requests there reach the transport and this route never runs. Rename the route.' });
  }
  return diagnostics;
}

export function checkReservedPaths(root: string, options: StaticAssetNamespaceOptions = {}): ReservedPathDiagnostic[] {
  const routes = options.routes ?? discoverRouteFacts(root, options.includeMarkdown ?? true);
  return [...checkStaticAssetNamespace(root, { ...options, routes }), ...checkTransportRouteNamespace(root, { routes })];
}
