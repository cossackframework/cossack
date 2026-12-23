import { readManifest, renderRecipe, resolveManifestRecipe } from '../src/index.js';

export async function recipeCapabilities(root) {
  const rendered = await renderRecipe(resolveManifestRecipe(await readManifest(root)), { projectName: 'app' });
  return Object.fromEntries([...rendered].filter(([, entry]) => entry.capability !== 'local-environment').map(([rel, entry]) => [rel, entry.capability]));
}

export async function recipeFiles(root) {
  return Object.keys(await recipeCapabilities(root)).sort();
}
