import { blocksShapeProblem } from './block-shape';
import { fieldProblems } from './fields';
import { MENU_LOCATION } from './menus';
import { settingControlProblems } from './settings-controls';
import { presetProblems, type ThemeManifest } from './theme';

const OPTION_KINDS = new Set(['string', 'text', 'enum', 'boolean', 'integer', 'number']);

/** @internal */
export function themeProblems(theme: unknown): string[] {
    if (!theme || typeof theme !== 'object' || Array.isArray(theme)) return ['theme must be an object.'];
    const value = theme as ThemeManifest;
    const problems: string[] = [];
    if (typeof value.label !== 'string' || !value.label.trim() || value.label.length > 60) problems.push('theme.label must be 1-60 characters.');
    if (value.description !== undefined && (typeof value.description !== 'string' || value.description.length > 300)) problems.push('theme.description can be at most 300 characters.');
    const locations = Object.entries(value.locations ?? {});
    if (locations.length > 8) problems.push('theme.locations: declare at most 8 menu locations.');
    for (const [name, label] of locations) {
        if (!MENU_LOCATION.test(name)) problems.push(`theme.locations: ${name} must be lowercase letters, digits and hyphens.`);
        if (typeof label !== 'string' || !label.trim() || label.length > 60) problems.push(`theme.locations.${name} needs a label of at most 60 characters.`);
    }
    if (value.extends !== undefined && (typeof value.extends !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value.extends))) problems.push('theme.extends must name a theme plugin.');
    const areas = Object.entries(value.areas ?? {});
    if (areas.length > 8) problems.push('theme.areas: declare at most 8 widget areas.');
    for (const [name, entry] of areas) {
        if (!MENU_LOCATION.test(name)) problems.push(`theme.areas: ${name} must be lowercase letters, digits and hyphens.`);
        const label = typeof entry === 'string' ? entry : entry && typeof entry === 'object' && !Array.isArray(entry) ? entry.label : undefined;
        if (typeof label !== 'string' || !label.trim() || label.length > 60) problems.push(`theme.areas.${name} needs a label of at most 60 characters.`);
        if (entry && typeof entry === 'object' && entry.blocks !== undefined) {
            const shape = blocksShapeProblem(entry.blocks);
            if (shape) problems.push(`theme.areas.${name}.blocks ${shape}`);
        }
    }
    const options = Object.entries(value.options ?? {});
    if (options.length > 16) problems.push('theme.options: declare at most 16 options.');
    for (const [name, option] of options) {
        if (['__proto__', 'constructor', 'prototype'].includes(name)) { problems.push(`theme.options.${name} is not a safe option name.`); continue; }
        if (!option || typeof option !== 'object' || !OPTION_KINDS.has(option.kind)) { problems.push(`theme.options.${name} must be a string, text, enum, boolean, integer or number field.`); continue; }
        if (option.unique || option.index || option.search || option.slugFrom || option.taxonomy || option.media) problems.push(`theme.options.${name} cannot be indexed, searched or derived.`);
        problems.push(...fieldProblems(name, option).map(problem => `theme.options: ${problem}`));
        problems.push(...settingControlProblems(name, option).map(problem => `theme.options: ${problem}`));
    }
    if (value.presets !== undefined) problems.push(...presetProblems(value.presets).map(problem => `theme.presets: ${problem}`));
    return problems;
}
