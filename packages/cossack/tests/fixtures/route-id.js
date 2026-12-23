export function routeId(manifest, applicationPath) {
  const key = Object.keys(manifest.filePathToId).find(file => file === applicationPath || file.endsWith(applicationPath));
  return key ? manifest.filePathToId[key] : undefined;
}
