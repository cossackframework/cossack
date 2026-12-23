import { FIELD_MEDIA_KINDS, validateValue } from './fields';
import type { SettingControl, SettingDeclaration } from './settings';

const COLOR_PATTERN = '#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})';
const CHECKLIST_PATTERN = '[A-Za-z0-9_-]{1,80}(?:,[A-Za-z0-9_-]{1,80})*';
const FILE_PATTERN = '(?:https?://[^\\s\\\\\\u0000-\\u001f\\u007f]+|/(?![/\\\\])[^\\s\\\\\\u0000-\\u001f\\u007f]*)';

export function settingControlPattern(control: SettingControl): string {
    // `$` would also permit a line break at the end.
    return `^(?:${control === 'color' ? COLOR_PATTERN : control === 'checklist' ? CHECKLIST_PATTERN : FILE_PATTERN})?(?![\\s\\S])`;
}

function controlValueProblem(declaration: SettingDeclaration, value: unknown): string | undefined {
    if (value === null || value === '' || typeof value !== 'string') return;
    if (declaration.control === 'color' && !new RegExp(settingControlPattern('color')).test(value)) {
        return 'must be a hex color such as #2563eb, optionally with alpha.';
    }
    if (declaration.control === 'file') {
        const message = 'must be an HTTP(S) URL or a root-relative file path.';
        if (!new RegExp(settingControlPattern('file')).test(value)) return message;
        try {
            const url = new URL(value, 'https://settings.invalid');
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return message;
        } catch { return message; }
    }
    return;
}

export function validateSettingValue(name: string, declaration: SettingDeclaration, value: unknown): string | undefined {
    return validateValue(name, declaration, value) ?? controlValueProblem(declaration, value);
}

export function settingControlProblems(name: string, declaration: SettingDeclaration): string[] {
    const problems: string[] = [];
    const at = `field ${name}`;
    const preview = declaration.control === 'icon-style' || declaration.control === 'palette';
    const sourced = declaration.control === 'checklist' ? declaration.source !== undefined && declaration.source !== 'media' : declaration.source === undefined;
    if (declaration.control !== undefined && (!['color', 'file', 'icon-style', 'palette', 'checklist'].includes(declaration.control)
        || declaration.kind !== (preview ? 'enum' : 'string') || declaration.multiple || declaration.media || !sourced)) {
        problems.push(`${at}: control is color or file on a single string without a source, checklist on a single string with a source, or icon-style or palette on an enum without a source.`);
    }
    if (declaration.fileKinds !== undefined && (declaration.control !== 'file' || !Array.isArray(declaration.fileKinds)
        || !declaration.fileKinds.length || declaration.fileKinds.some(kind => !(FIELD_MEDIA_KINDS as readonly string[]).includes(kind))
        || new Set(declaration.fileKinds).size !== declaration.fileKinds.length)) {
        problems.push(`${at}: fileKinds applies to file controls and lists distinct ${FIELD_MEDIA_KINDS.join(', ')} kinds.`);
    }
    if (!problems.length && declaration.control !== undefined && declaration.default !== undefined) {
        const problem = validateSettingValue(name, declaration, declaration.default);
        if (problem) problems.push(`${at}: default ${problem}`);
    }
    return problems;
}
