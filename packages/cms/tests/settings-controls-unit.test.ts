import { describe, expect, it, vi } from 'vitest';
import type { RomeDB } from '@cossackframework/romedb';
import { general, pluginSettingsProblems, settingRoles, settingsJsonSchema, themeProblems, twoFactorRequired, userPrincipal, validateSettingValue, type SettingDeclaration, type SettingsGroup } from '../src/internal';
import { CmsSettings } from '../src/server/site-settings';

const color: SettingDeclaration = { kind: 'string', control: 'color', default: '#2563eb' };
const file: SettingDeclaration = { kind: 'string', control: 'file', fileKinds: ['document'], nullable: true, default: null };
const declaration = (field: unknown) => ({ label: 'Brand', fields: { value: field } });
const group: SettingsGroup = { id: 'plugin:brand', plugin: 'brand', label: 'Brand', json: true, fields: { color, file } };
const context = { principal: { kind: 'system', reason: 'settings controls tests' } } as const;

describe('rich settings declarations', () => {
    it('accepts controls as scalar plugin and theme options', () => {
        expect(pluginSettingsProblems({ label: 'Brand', fields: { color, file } })).toEqual([]);
        expect(themeProblems({ label: 'Brand', options: { color, file } })).toEqual([]);
        for (const value of ['', '#fff', '#ABCD', '#123456', '#12345678', null]) {
            expect(pluginSettingsProblems(declaration({ ...color, nullable: true, default: value }))).toEqual([]);
        }
        for (const value of ['', '/media/file.pdf', 'https://cdn.example/file.pdf', 'http://localhost:3000/file', null]) {
            expect(pluginSettingsProblems(declaration({ ...file, default: value }))).toEqual([]);
        }
    });

    it('rejects incompatible control metadata and invalid defaults before registration', () => {
        for (const value of [
            { kind: 'string', control: 'unsupported' }, { kind: 'text', control: 'color' },
            { kind: 'boolean', control: 'file' }, { ...color, default: 'red' },
            { ...file, default: 'javascript:alert(1)' }, { ...file, default: ['file.pdf'] },
            { ...color, fileKinds: ['image'] }, { kind: 'string', fileKinds: ['image'] },
            { ...file, fileKinds: [] }, { ...file, fileKinds: 'image' }, { ...file, fileKinds: ['unknown'] },
            { ...file, fileKinds: ['image', 'image'] }, { ...file, fileKinds: [{}] },
        ]) expect(pluginSettingsProblems(declaration(value)).length).toBeGreaterThan(0);
        expect(themeProblems({ label: 'Brand', options: { color: { ...color, default: 'red' } } })).toEqual([expect.stringContaining('default must be a hex color')]);
    });

    it('also rejects incompatible controls in application settings groups', () => {
        const db = {} as RomeDB;
        for (const field of [
            { ...file, multiple: true }, { ...file, media: true }, { ...file, source: 'media' as const },
            { ...color, default: '#12345' },
        ]) expect(() => new CmsSettings(db, [{ ...group, fields: { value: field } }])).toThrow();
    });
});

describe('rich settings values', () => {
    it('accepts hex colors with optional alpha and preserves existing required/null rules', () => {
        for (const value of ['', '#123', '#abcd', '#ABCDEF', '#12345678']) expect(validateSettingValue('color', color, value)).toBeUndefined();
        for (const value of ['red', '#12', '#12345', '#1234567', '#123456789', '#zzzzzz', ' #fff', '#fff\n', 12, null, {}]) {
            expect(validateSettingValue('color', color, value)).toEqual(expect.any(String));
        }
        expect(validateSettingValue('color', { ...color, nullable: true }, null)).toBeUndefined();
        expect(validateSettingValue('color', { ...color, required: true }, '')).toBe('is required.');
        expect(validateSettingValue('color', { ...color, pattern: '#[0-9a-f]{6}' }, '#ABCDEF')).toBe('has an invalid format.');
    });

    it('accepts file URLs and rejects unsafe or malformed URL forms', () => {
        for (const value of ['', null, '/media/a%20b.pdf', '/media/image.svg?size=100#preview', 'https://cdn.example/file.pdf', 'http://localhost:3000/file']) {
            expect(validateSettingValue('file', file, value)).toBeUndefined();
        }
        for (const value of [
            'javascript:alert(1)', 'data:image/png;base64,AA', 'file:///tmp/a', 'media/document.pdf',
            '//example.com/file', '/\\example.com/file', 'https://example.com\\file', 'https://',
            'https://user:password@example.com/file', 'https://example.com/file\n', '/file\u0000.pdf', '/my file.pdf',
            'https://example.com:999999/file', ['https://example.com/file'], {}, true,
        ]) expect(validateSettingValue('file', file, value)).toEqual(expect.any(String));
        expect(validateSettingValue('file', { ...file, required: true }, '')).toBe('is required.');
        expect(validateSettingValue('file', { ...file, nullable: false }, null)).toBe('cannot be null.');
    });

    it('describes control syntax alongside author patterns in the JSON editor', () => {
        const schema = settingsJsonSchema([{ ...group, fields: { color: { ...color, pattern: '#[A-F0-9]+' }, file } }]) as { properties: Record<string, { properties: Record<string, { type: unknown; pattern: string; allOf?: { pattern: string }[] }> }> };
        const fields = schema.properties[group.id]!.properties;
        expect(fields.color!.type).toBe('string');
        expect(fields.color!.pattern).toBe('^(?:#[A-F0-9]+)$');
        expect(new RegExp(fields.color!.allOf![0]!.pattern).test('#ABC')).toBe(true);
        expect(new RegExp(fields.color!.allOf![0]!.pattern).test('#ABCDE')).toBe(false);
        expect(fields.file!.type).toEqual(['string', 'null']);
        expect(new RegExp(fields.file!.pattern).test('/media/file.pdf')).toBe(true);
        expect(new RegExp(fields.file!.pattern).test('javascript:alert(1)')).toBe(false);
    });

    it('rejects invalid values before either save path writes and reports invalid stored overrides', async () => {
        const read = vi.fn(async () => ({ sequence: 1, results: [{ rows: [['plugin:brand.color', '"red"'], ['plugin:brand.file', '"javascript:alert(1)"']] }] }));
        const write = vi.fn();
        const settings = new CmsSettings({ read, write } as unknown as RomeDB, [group]);
        await expect(settings.update(group.id, { color: 'red', file: '//example.com/file' }, context)).rejects.toMatchObject({ code: 'CMS_VALIDATION', fields: { color: expect.any(String), file: expect.any(String) } });
        await expect(settings.applyDocument({ [group.id]: { color: '#12', file: 'data:text/plain,hello' } }, context)).rejects.toMatchObject({ code: 'CMS_VALIDATION', fields: { 'plugin:brand.color': expect.any(String), 'plugin:brand.file': expect.any(String) } });
        expect(write).not.toHaveBeenCalled();
        expect(await settings.all()).toEqual({ 'plugin:brand.color': '#2563eb', 'plugin:brand.file': null });
        await expect(settings.snapshot(context)).rejects.toMatchObject({ code: 'CMS_VALIDATION', fields: { 'plugin:brand.color': expect.any(String), 'plugin:brand.file': expect.any(String) } });
        await expect(settings.exportDocument(context)).rejects.toMatchObject({ code: 'CMS_VALIDATION' });
        await expect(settings.applyDocument({ [group.id]: { color: '#fff' } }, context)).rejects.toMatchObject({ code: 'CMS_VALIDATION', fields: { 'plugin:brand.file': expect.any(String) } });
        expect(write).not.toHaveBeenCalled();
    });
});

describe('checklist settings and two-step sign-in by role', () => {
    const roles: SettingDeclaration = { kind: 'string', control: 'checklist', source: 'roles', default: '', pattern: '(?:[A-Za-z0-9_-]{1,80}(?:,[A-Za-z0-9_-]{1,80}){0,19})?' };

    it('takes a checklist on a single string with a source, and nowhere else', () => {
        const db = {} as RomeDB;
        const groupOf = (field: SettingDeclaration) => [{ id: 'access', label: 'Access', fields: { value: field } }];
        expect(() => new CmsSettings(db, groupOf(roles))).not.toThrow();
        for (const field of [{ ...roles, source: undefined }, { ...roles, source: 'media' as const }, { ...color, source: 'roles' as const }, { ...roles, multiple: true }]) {
            expect(() => new CmsSettings(db, groupOf(field))).toThrow();
        }
        expect(validateSettingValue('value', roles, 'admin,manager')).toBeUndefined();
        expect(validateSettingValue('value', roles, 'admin, manager')).toBeDefined();
    });

    it('reads the roles of a checklist value', () => {
        expect(settingRoles('admin,manager,admin')).toEqual(['admin', 'manager']);
        expect(settingRoles('')).toEqual([]);
        expect(settingRoles(null)).toEqual([]);
    });

    it('asks dashboard users for a second factor, all of them or those of the named roles', () => {
        const staff = userPrincipal('u1', ['staff'], ['cms:dashboard']);
        const manager = userPrincipal('u2', ['manager'], ['cms:dashboard']);
        const subscriber = userPrincipal('u3', ['subscriber'], []);
        expect(twoFactorRequired(staff, { required: false, roles: '' })).toBe(false);
        expect(twoFactorRequired(staff, { required: true, roles: '' })).toBe(true);
        expect(twoFactorRequired(subscriber, { required: true, roles: '' })).toBe(false);
        expect(twoFactorRequired(staff, { required: true, roles: 'admin,manager' })).toBe(false);
        expect(twoFactorRequired(manager, { required: true, roles: 'admin,manager' })).toBe(true);
        expect(twoFactorRequired(subscriber, { required: true, roles: 'subscriber' })).toBe(false);
        expect(twoFactorRequired({ kind: 'system', reason: 'test' }, { required: true, roles: '' })).toBe(false);
    });

    it('declares the roles setting in General', () => {
        expect(general.fields.twoFactorRoles).toMatchObject({ control: 'checklist', source: 'roles', default: '' });
    });
});
