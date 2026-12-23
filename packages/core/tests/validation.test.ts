import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import { validateValue, validateValueAsync, validateProperty, validateAll, getValidationRules, validateObject, flattenRuleTree, ValidationRule, ValidationConfig, storeRules, getError, hasError } from '../src/shared/validation';
import { Validate, Store } from '../src/shared/decorators';

describe('Validation', () => {
    describe('validateValue', () => {
        describe('required', () => {
            it('should fail for empty string', () => {
                const rules: ValidationRule = { required: true };
                expect(validateValue('', rules).valid).toBe(false);
            });

            it('should fail for null', () => {
                const rules: ValidationRule = { required: true };
                expect(validateValue(null, rules).valid).toBe(false);
            });

            it('should fail for undefined', () => {
                const rules: ValidationRule = { required: true };
                expect(validateValue(undefined, rules).valid).toBe(false);
            });

            it('should pass for non-empty string', () => {
                const rules: ValidationRule = { required: true };
                expect(validateValue('hello', rules).valid).toBe(true);
            });

            it('should pass for non-empty array', () => {
                const rules: ValidationRule = { required: true };
                expect(validateValue([1, 2, 3], rules).valid).toBe(true);
            });

            it('should pass for number zero', () => {
                const rules: ValidationRule = { required: true };
                expect(validateValue(0, rules).valid).toBe(true);
            });
        });

        describe('minLength', () => {
            it('should fail for string shorter than minLength', () => {
                const rules: ValidationRule = { minLength: 5 };
                expect(validateValue('abc', rules).valid).toBe(false);
            });

            it('should pass for string equal to minLength', () => {
                const rules: ValidationRule = { minLength: 5 };
                expect(validateValue('abcde', rules).valid).toBe(true);
            });

            it('should pass for string longer than minLength', () => {
                const rules: ValidationRule = { minLength: 5 };
                expect(validateValue('abcdef', rules).valid).toBe(true);
            });

            it('should work on arrays', () => {
                const rules: ValidationRule = { minLength: 3 };
                expect(validateValue([1, 2], rules).valid).toBe(false);
                expect(validateValue([1, 2, 3], rules).valid).toBe(true);
            });
        });

        describe('maxLength', () => {
            it('should fail for string longer than maxLength', () => {
                const rules: ValidationRule = { maxLength: 5 };
                expect(validateValue('abcdef', rules).valid).toBe(false);
            });

            it('should pass for string equal to maxLength', () => {
                const rules: ValidationRule = { maxLength: 5 };
                expect(validateValue('abcde', rules).valid).toBe(true);
            });

            it('should pass for string shorter than maxLength', () => {
                const rules: ValidationRule = { maxLength: 5 };
                expect(validateValue('abc', rules).valid).toBe(true);
            });
        });

        describe('min', () => {
            it('should fail for number less than min', () => {
                const rules: ValidationRule = { min: 10 };
                expect(validateValue(5, rules).valid).toBe(false);
            });

            it('should pass for number equal to min', () => {
                const rules: ValidationRule = { min: 10 };
                expect(validateValue(10, rules).valid).toBe(true);
            });

            it('should pass for number greater than min', () => {
                const rules: ValidationRule = { min: 10 };
                expect(validateValue(15, rules).valid).toBe(true);
            });
        });

        describe('max', () => {
            it('should fail for number greater than max', () => {
                const rules: ValidationRule = { max: 10 };
                expect(validateValue(15, rules).valid).toBe(false);
            });

            it('should pass for number equal to max', () => {
                const rules: ValidationRule = { max: 10 };
                expect(validateValue(10, rules).valid).toBe(true);
            });

            it('should pass for number less than max', () => {
                const rules: ValidationRule = { max: 10 };
                expect(validateValue(5, rules).valid).toBe(true);
            });
        });

        describe('pattern', () => {
            it('should fail for string not matching pattern', () => {
                const rules: ValidationRule = { pattern: /^[a-z]+$/ };
                expect(validateValue('ABC', rules).valid).toBe(false);
            });

            it('should pass for string matching pattern', () => {
                const rules: ValidationRule = { pattern: /^[a-z]+$/ };
                expect(validateValue('abc', rules).valid).toBe(true);
            });
        });

        describe('email', () => {
            it('should fail for invalid email', () => {
                const rules: ValidationRule = { email: true };
                expect(validateValue('notanemail', rules).valid).toBe(false);
                expect(validateValue('missing@domain', rules).valid).toBe(false);
            });

            it('should pass for valid email', () => {
                const rules: ValidationRule = { email: true };
                expect(validateValue('test@example.com', rules).valid).toBe(true);
            });
        });

        describe('url', () => {
            it('should fail for invalid URL', () => {
                const rules: ValidationRule = { url: true };
                expect(validateValue('not-a-url', rules).valid).toBe(false);
            });

            it('should pass for valid URL', () => {
                const rules: ValidationRule = { url: true };
                expect(validateValue('https://example.com', rules).valid).toBe(true);
                expect(validateValue('http://example.com', rules).valid).toBe(true);
            });
        });

        describe('custom validator', () => {
            it('should use custom validator function', () => {
                const rules: ValidationRule = {
                    custom: (value: any) => value === 'secret'
                };
                expect(validateValue('secret', rules).valid).toBe(true);
                expect(validateValue('wrong', rules).valid).toBe(false);
            });

            it('should use custom message when provided', () => {
                const rules: ValidationRule = {
                    required: true,
                    message: 'Custom error message'
                };
                const result = validateValue('', rules);
                expect(result.valid).toBe(false);
                expect(result.message).toBe('Custom error message');
            });
        });

        describe('combined rules', () => {
            it('should validate multiple rules', () => {
                const rules: ValidationRule = {
                    required: true,
                    minLength: 3,
                    maxLength: 10
                };
                expect(validateValue('ab', rules).valid).toBe(false);
                expect(validateValue('abc', rules).valid).toBe(true);
                expect(validateValue('abcdefghijkl', rules).valid).toBe(false);
            });
        });
    });

    describe('coerce', () => {
        describe('number coercion', () => {
            it('coerces a numeric string to a number in result.value', () => {
                const result = validateValue('25', { coerce: 'number' });
                expect(result.valid).toBe(true);
                expect(result.value).toBe(25);
                expect(typeof result.value).toBe('number');
            });

            it('fails for a non-numeric string (NaN)', () => {
                const result = validateValue('abc', { coerce: 'number', message: 'Not a number' });
                expect(result.valid).toBe(false);
                expect(result.message).toBe('Not a number');
            });

            it('never coerces empty strings (stays empty, passes when not required)', () => {
                const result = validateValue('', { coerce: 'number' });
                expect(result.valid).toBe(true);
                expect(result.value).toBe('');
            });

            it('still fails required for an empty string before coercion', () => {
                const result = validateValue('', { required: true, coerce: 'number' });
                expect(result.valid).toBe(false);
            });

            it('feeds the coerced value to min/max', () => {
                expect(validateValue('20', { coerce: 'number', min: 18 }).valid).toBe(true);
                expect(validateValue('15', { coerce: 'number', min: 18 }).valid).toBe(false);
                expect(validateValue('30', { coerce: 'number', max: 25 }).valid).toBe(false);
            });
        });

        describe('boolean coercion', () => {
            it('maps common truthy form values to true', () => {
                for (const v of ['true', '1', 'on', 'yes', 'TRUE', 'On']) {
                    const result = validateValue(v, { coerce: 'boolean' });
                    expect(result.valid).toBe(true);
                    expect(result.value).toBe(true);
                }
            });

            it('maps everything else to false (not a failure)', () => {
                for (const v of ['false', '0', 'off', 'no', 'random']) {
                    const result = validateValue(v, { coerce: 'boolean' });
                    expect(result.valid).toBe(true);
                    expect(result.value).toBe(false);
                }
            });

            it('passes through a native boolean', () => {
                expect(validateValue(true, { coerce: 'boolean' }).value).toBe(true);
                expect(validateValue(false, { coerce: 'boolean' }).value).toBe(false);
            });
        });

        describe('date coercion', () => {
            it('coerces an ISO date string to a Date', () => {
                const result = validateValue('2024-01-15', { coerce: 'date' });
                expect(result.valid).toBe(true);
                expect(result.value).toBeInstanceOf(Date);
                expect((result.value as Date).toISOString()).toBe('2024-01-15T00:00:00.000Z');
            });

            it('fails for an invalid date string', () => {
                const result = validateValue('not-a-date', { coerce: 'date' });
                expect(result.valid).toBe(false);
            });
        });

        describe('custom validators run against the coerced value', () => {
            it('passes the coerced number to a sync custom validator', () => {
                const isEven = (v: any) => typeof v === 'number' && v % 2 === 0;
                expect(validateValue('4', { coerce: 'number', custom: isEven }).valid).toBe(true);
                expect(validateValue('3', { coerce: 'number', custom: isEven }).valid).toBe(false);
            });

            it('passes the coerced value to customAsync', async () => {
                const seen: any[] = [];
                const check = async (v: any) => { seen.push(v); return v > 0; };
                await validateValueAsync('7', { coerce: 'number', customAsync: check });
                expect(seen[0]).toBe(7);
            });
        });
    });

    describe('validateValueAsync', () => {
        it('should return valid for sync rules', async () => {
            const rules: ValidationRule = { required: true };
            const result = await validateValueAsync('test', rules);
            expect(result.valid).toBe(true);
        });

        it('should fail for customAsync returning false', async () => {
            const rules: ValidationRule = {
                customAsync: async () => false
            };
            const result = await validateValueAsync('test', rules);
            expect(result.valid).toBe(false);
        });

        it('should pass for customAsync returning true', async () => {
            const rules: ValidationRule = {
                customAsync: async () => true
            };
            const result = await validateValueAsync('test', rules);
            expect(result.valid).toBe(true);
        });

        it('should run sync validation first, then async', async () => {
            const rules: ValidationRule = {
                required: true,
                customAsync: async () => false
            };
            const result = await validateValueAsync('', rules);
            expect(result.valid).toBe(false);
        });
    });

    describe('@Validate decorator', () => {
        it('should store validation rules in metadata', () => {
            class TestClass {
                @Validate({ rules: { required: true, email: true } })
                email = '';
            }

            const rules = getValidationRules(new TestClass());
            expect(rules.email).toBeDefined();
            expect(rules.email.rules.required).toBe(true);
            expect(rules.email.rules.email).toBe(true);
        });

        it('should store default config when not provided', () => {
            class TestClass {
                @Validate({ rules: { required: true } })
                field = '';
            }

            const rules = getValidationRules(new TestClass());
            expect(rules.field.config.trigger).toBe('all');
            expect(rules.field.config.runOn).toBe('both');
            expect(rules.field.config.errorProperty).toBe('errors');
        });

        it('should store custom config when provided', () => {
            class TestClass {
                @Validate({
                    rules: { required: true },
                    config: { trigger: 'blur', runOn: 'client', errorProperty: 'validationErrors', debounce: 300 }
                })
                field = '';
            }

            const rules = getValidationRules(new TestClass());
            expect(rules.field.config.trigger).toBe('blur');
            expect(rules.field.config.runOn).toBe('client');
            expect(rules.field.config.errorProperty).toBe('validationErrors');
            expect(rules.field.config.debounce).toBe(300);
        });

        it('should allow chaining @Validate on same property', () => {
            class TestClass {
                @Validate({ rules: { required: true } })
                @Validate({ rules: { email: true } })
                field = '';
            }

            const rules = getValidationRules(new TestClass());
            expect(rules.field).toBeDefined();
            expect(rules.field.rules.required || rules.field.rules.email).toBe(true);
        });
    });

    describe('validateProperty / validateAll', () => {
        function makeComponent<T extends new (...args: any[]) => any>(
            Klass: T,
            initialValues: Record<string, any> = {}
        ): InstanceType<T> & {
            getProperty(name: string): any;
            setProperty(name: string, value: any): void;
            requestUpdate(): void;
            isServer: boolean;
        } {
            const comp = new Klass() as any;
            const store: Record<string, any> = { errors: {}, ...initialValues };
            comp.getProperty = (name: string) => store[name];
            comp.setProperty = (name: string, value: any) => { store[name] = value; };
            comp.requestUpdate = vi.fn();
            comp.isServer = false;
            return comp;
        }

        class ValidationComponent {
            @Validate({
                rules: { required: true },
                config: { trigger: 'blur', runOn: 'both' }
            })
            blurField = '';

            @Validate({
                rules: { required: true },
                config: { trigger: 'input', runOn: 'both' }
            })
            inputField = '';

            @Validate({
                rules: { required: true },
                config: { trigger: 'all', runOn: 'both' }
            })
            allField = '';
        }

        describe('trigger config', () => {
            it('skips validation when trigger hint does not match config trigger', async () => {
                const comp = makeComponent(ValidationComponent, { blurField: '' });
                const result = await validateProperty(comp, 'blurField', 'input');
                expect(result).toBe(true);
                expect(comp.getProperty('errors').blurField).toBeUndefined();
            });

            it('validates when trigger hint matches config trigger', async () => {
                const comp = makeComponent(ValidationComponent, { blurField: '' });
                const result = await validateProperty(comp, 'blurField', 'blur');
                expect(result).toBe(false);
                expect(comp.getProperty('errors').blurField).toBeDefined();
            });

            it('validates when config trigger is "all" regardless of hint', async () => {
                const comp = makeComponent(ValidationComponent, { allField: '' });
                expect(await validateProperty(comp, 'allField', 'input')).toBe(false);
                const comp2 = makeComponent(ValidationComponent, { allField: '' });
                expect(await validateProperty(comp2, 'allField', 'blur')).toBe(false);
            });

            it('always validates when no trigger hint is provided (backward compat)', async () => {
                const comp = makeComponent(ValidationComponent, { blurField: '' });
                const result = await validateProperty(comp, 'blurField');
                expect(result).toBe(false);
                expect(comp.getProperty('errors').blurField).toBeDefined();
            });

            it('validateAll with no trigger validates every field regardless of config', async () => {
                const comp = makeComponent(ValidationComponent, {
                    blurField: '',
                    inputField: '',
                    allField: ''
                });
                const result = await validateAll(comp);
                expect(result).toBe(false);
                const errors = comp.getProperty('errors');
                expect(errors.blurField).toBeDefined();
                expect(errors.inputField).toBeDefined();
                expect(errors.allField).toBeDefined();
            });

            it('validateAll with a trigger hint only validates matching fields', async () => {
                const comp = makeComponent(ValidationComponent, {
                    blurField: '',
                    inputField: '',
                    allField: ''
                });
                await validateAll(comp, 'blur');
                const errors = comp.getProperty('errors');
                expect(errors.blurField).toBeDefined();
                expect(errors.inputField).toBeUndefined();
                expect(errors.allField).toBeDefined();
            });
        });

        describe('stale async guard', () => {
            it('discards stale async results when a newer validation starts', async () => {
                let resolveFirst: (v: boolean) => void = () => {};
                let resolveSecond: (v: boolean) => void = () => {};
                const firstCall = new Promise<boolean>(r => { resolveFirst = r; });
                const secondCall = new Promise<boolean>(r => { resolveSecond = r; });
                let callCount = 0;

                class AsyncComponent {
                    @Validate({
                        rules: {
                            customAsync: async () => {
                                callCount++;
                                return callCount === 1 ? firstCall : secondCall;
                            },
                            message: 'Invalid value'
                        },
                        config: { trigger: 'all', runOn: 'both' }
                    })
                    field = '';
                }

                const comp = makeComponent(AsyncComponent, { field: 'x' });

                const p1 = validateProperty(comp, 'field');
                const p2 = validateProperty(comp, 'field');

                resolveFirst(false);
                resolveSecond(true);

                const [r1, r2] = await Promise.all([p1, p2]);

                const errors = comp.getProperty('errors');
                expect(errors.field).toBeUndefined();
                expect(r2).toBe(true);
                void r1;
            });

            it('keeps the latest result even if it arrives after a stale valid result', async () => {
                let resolveFirst: (v: boolean) => void = () => {};
                let resolveSecond: (v: boolean) => void = () => {};
                const firstCall = new Promise<boolean>(r => { resolveFirst = r; });
                const secondCall = new Promise<boolean>(r => { resolveSecond = r; });
                let callCount = 0;

                class AsyncComponent {
                    @Validate({
                        rules: {
                            customAsync: async () => {
                                callCount++;
                                return callCount === 1 ? firstCall : secondCall;
                            },
                            message: 'Invalid value'
                        },
                        config: { trigger: 'all', runOn: 'both' }
                    })
                    field = '';
                }

                const comp = makeComponent(AsyncComponent, { field: 'x' });

                const p1 = validateProperty(comp, 'field');
                const p2 = validateProperty(comp, 'field');

                resolveFirst(true);
                resolveSecond(false);

                await Promise.all([p1, p2]);

                const errors = comp.getProperty('errors');
                expect(errors.field).toBe('Invalid value');
            });
        });
    });

    describe('store / dot-path validation', () => {
        function makeStoreComponent<T extends new (...args: any[]) => any>(
            Klass: T,
            initialValues: Record<string, any> = {},
        ): InstanceType<T> & {
            getProperty(name: string): any;
            setProperty(name: string, value: any): void;
            requestUpdate(): void;
            isServer: boolean;
        } {
            const comp = new Klass() as any;
            const store: Record<string, any> = { errors: {}, ...initialValues };
            comp.getProperty = (name: string) => store[name];
            comp.setProperty = (name: string, value: any) => { store[name] = value; };
            comp.requestUpdate = vi.fn();
            comp.isServer = false;
            return comp;
        }

        class StoreValidationComponent {
            @Validate({
                rules: {
                    email: { required: true, email: true, message: 'Bad email' },
                    address: {
                        zip: { required: true, pattern: /^\d{5}$/, message: 'Bad ZIP' },
                    },
                    tags: { required: true, minLength: 1, message: 'Add a tag' },
                },
                config: { trigger: 'all', runOn: 'both' },
            })
            form: any;
        }

        it('reads a nested value via dot-path for validation', async () => {
            const comp = makeStoreComponent(StoreValidationComponent, {
                form: { email: 'not-an-email', address: { zip: '' }, tags: [] },
            });
            const valid = await validateProperty(comp, 'form.email');
            expect(valid).toBe(false);
            expect(comp.getProperty('errors')['form.email']).toBe('Bad email');
        });

        it('passes for a valid nested value and clears any prior error', async () => {
            const comp = makeStoreComponent(StoreValidationComponent, {
                form: { email: 'good@example.com', address: { zip: '' }, tags: [] },
            });
            comp.getProperty('errors')['form.email'] = 'stale';
            const valid = await validateProperty(comp, 'form.email');
            expect(valid).toBe(true);
            expect(comp.getProperty('errors')['form.email']).toBeUndefined();
        });

        it('resolves a multi-level dot-path (form.address.zip)', async () => {
            const comp = makeStoreComponent(StoreValidationComponent, {
                form: { email: 'a@b.com', address: { zip: 'abc' }, tags: ['x'] },
            });
            const valid = await validateProperty(comp, 'form.address.zip');
            expect(valid).toBe(false);
            expect(comp.getProperty('errors')['form.address.zip']).toBe('Bad ZIP');
        });

        it('validates an array field by dot-path (minLength)', async () => {
            const comp = makeStoreComponent(StoreValidationComponent, {
                form: { email: 'a@b.com', address: { zip: '12345' }, tags: [] },
            });
            const valid = await validateProperty(comp, 'form.tags');
            expect(valid).toBe(false);
            expect(comp.getProperty('errors')['form.tags']).toBe('Add a tag');
        });

        it('validateAll validates every dot-path rule', async () => {
            const comp = makeStoreComponent(StoreValidationComponent, {
                form: { email: 'bad', address: { zip: 'bad' }, tags: [] },
            });
            const valid = await validateAll(comp);
            expect(valid).toBe(false);
            const errors = comp.getProperty('errors');
            expect(errors['form.email']).toBeDefined();
            expect(errors['form.address.zip']).toBeDefined();
            expect(errors['form.tags']).toBeDefined();
        });

        it('validateAll passes when every nested field is valid', async () => {
            const comp = makeStoreComponent(StoreValidationComponent, {
                form: {
                    email: 'good@example.com',
                    address: { zip: '12345' },
                    tags: ['x'],
                },
            });
            const valid = await validateAll(comp);
            expect(valid).toBe(true);
        });

        it('customAsync receives the component and resolves a nested value', async () => {
            class AsyncStoreComponent {
                @Validate({
                    rules: {
                        code: {
                            required: true,
                            customAsync: async (value: string, component: any) => {
                                return component.check(value);
                            },
                            message: 'Invalid code',
                        },
                    },
                    config: { trigger: 'all', runOn: 'both' },
                })
                form: any;
            }
            const comp = makeStoreComponent(AsyncStoreComponent, {
                form: { code: 'WRONG' },
            });
            (comp as any).check = vi.fn().mockResolvedValue(false);
            const valid = await validateProperty(comp, 'form.code');
            expect(valid).toBe(false);
            expect((comp as any).check).toHaveBeenCalledWith('WRONG');
            expect(comp.getProperty('errors')['form.code']).toBe('Invalid code');
        });

        it('returns true for a dot-path with no registered rule (no-op)', async () => {
            const comp = makeStoreComponent(StoreValidationComponent, {
                form: { email: '', address: { zip: '' }, tags: [] },
            });
            const valid = await validateProperty(comp, 'form.unknown');
            expect(valid).toBe(true);
            expect(comp.getProperty('errors')['form.unknown']).toBeUndefined();
        });

        it('backward-compat: flat single-rule fields still validate via getProperty', async () => {
            class FlatComponent {
                @Validate({
                    rules: { required: true, message: 'Required' },
                    config: { trigger: 'all', runOn: 'both' },
                })
                email = '';
            }
            const comp = makeStoreComponent(FlatComponent, { email: '' });
            const valid = await validateProperty(comp, 'email');
            expect(valid).toBe(false);
            expect(comp.getProperty('errors').email).toBe('Required');
        });

        it('end-to-end: nested storeRules validate via the full prefixed path', async () => {
            interface FormShape { email: string; address: { zip: string } }
            class StoreRulesComponent {
                @Store()
                @Validate({
                    rules: storeRules<FormShape>({
                        email: { required: true, email: true, message: 'Bad email' },
                        address: { zip: { required: true, pattern: /^\d{5}$/, message: 'Bad ZIP' } },
                    }),
                    config: { trigger: 'all', runOn: 'both' },
                })
                form: any;
            }
            const comp = makeStoreComponent(StoreRulesComponent, {
                form: { email: 'not-an-email', address: { zip: 'abc' } },
            });
            const emailValid = await validateProperty(comp, 'form.email');
            expect(emailValid).toBe(false);
            expect(comp.getProperty('errors')['form.email']).toBe('Bad email');

            const zipValid = await validateProperty(comp, 'form.address.zip');
            expect(zipValid).toBe(false);
            expect(comp.getProperty('errors')['form.address.zip']).toBe('Bad ZIP');

            const allValid = await validateAll(comp);
            expect(allValid).toBe(false);
        });
    });

    describe('validateObject (standalone, component-free)', () => {
        interface MyForm {
            name: string;
            email: string;
            address: { zip: string };
            tags: string[];
        }

        it('returns valid=true and no errors when all rules pass', async () => {
            const data: MyForm = {
                name: 'Alice',
                email: 'alice@example.com',
                address: { zip: '12345' },
                tags: ['a'],
            };
            const { valid, errors, data: out } = await validateObject(data, {
                name: { required: true },
                email: { required: true, email: true },
                address: { zip: { required: true, pattern: /^\d{5}$/ } },
            });
            expect(valid).toBe(true);
            expect(errors).toEqual({});
            expect(out).toBe(data);
        });

        it('collects the first failing message per dot-path key (nested + flat)', async () => {
            const data: MyForm = {
                name: '',
                email: 'not-an-email',
                address: { zip: 'abc' },
                tags: [],
            };
            const { valid, errors, flatErrors } = await validateObject(data, {
                name: { required: true, message: 'Name is required' },
                email: { email: true, message: 'Bad email' },
                address: { zip: { required: true, pattern: /^\d{5}$/, message: 'Bad ZIP' } },
            });
            expect(valid).toBe(false);
            expect((errors as any).name).toBe('Name is required');
            expect((errors as any).email).toBe('Bad email');
            expect((errors as any).address.zip).toBe('Bad ZIP');
            expect(flatErrors['name']).toBe('Name is required');
            expect(flatErrors['email']).toBe('Bad email');
            expect(flatErrors['address.zip']).toBe('Bad ZIP');
        });

        it('nested errors mirror the form type structure (option chaining)', async () => {
            const data: MyForm = {
                name: 'ok', email: 'a@b.com', address: { zip: '' }, tags: [],
            };
            const { errors } = await validateObject(data, {
                address: { zip: { required: true, message: 'ZIP required' } },
            });
            expect((errors as any)?.address?.zip).toBe('ZIP required');
            expect((errors as any)?.name).toBeUndefined();
        });

        it('resolves nested dot-paths and reports missing intermediate keys', async () => {
            const data = { address: {} } as unknown as MyForm;
            const { valid, flatErrors } = await validateObject(data, {
                address: { zip: { required: true, message: 'ZIP required' } },
            });
            expect(valid).toBe(false);
            expect(flatErrors['address.zip']).toBe('ZIP required');
        });

        it('returns valid=true when no rules are provided', async () => {
            const data: MyForm = {
                name: '', email: '', address: { zip: '' }, tags: [],
            };
            const { valid, errors } = await validateObject(data, {});
            expect(valid).toBe(true);
            expect(errors).toEqual({});
        });

        it('supports customAsync rules (no component passed)', async () => {
            const data: MyForm = {
                name: 'x', email: 'a@b.com', address: { zip: '12345' }, tags: [],
            };
            const check = vi.fn(async (value: string) => value === 'ok');
            const { valid } = await validateObject(data, {
                name: { customAsync: check, message: 'must be ok' },
            });
            expect(valid).toBe(false);
            expect(check).toHaveBeenCalledWith('x', undefined);
        });

        it('works on null-proto objects (from parseFormData)', async () => {
            const data = Object.assign(Object.create(null), {
                name: 'Alice',
                address: Object.assign(Object.create(null), { zip: '12345' }),
            }) as unknown as MyForm;
            const { valid } = await validateObject(data, {
                name: { required: true },
                address: { zip: { required: true, pattern: /^\d{5}$/ } },
            });
            expect(valid).toBe(true);
        });

        it('writes coerced values back into data', async () => {
            interface CoerceForm { age: string; active: string; name: string }
            const data: CoerceForm = { age: '25', active: 'on', name: 'Alice' };
            const { valid, data: out } = await validateObject(data, {
                age: { coerce: 'number', min: 18 },
                active: { coerce: 'boolean' },
            });
            expect(valid).toBe(true);
            expect(out.age).toBe(25);
            expect(typeof out.age).toBe('number');
            expect(out.active).toBe(true);
            expect(out.name).toBe('Alice');
        });

        it('coerces nested fields', async () => {
            interface NestedCoerce { profile: { age: string } }
            const data: NestedCoerce = { profile: { age: '42' } };
            const { valid, data: out } = await validateObject(data, {
                profile: { age: { coerce: 'number' } },
            });
            expect(valid).toBe(true);
            expect(out.profile.age).toBe(42);
        });

        it('retains the original value when coercion fails', async () => {
            interface CoerceForm { age: string }
            const data: CoerceForm = { age: 'abc' };
            const { valid, data: out } = await validateObject(data, {
                age: { coerce: 'number' },
            });
            expect(valid).toBe(false);
            expect(out.age).toBe('abc');
        });

        it('does not coerce empty optional fields', async () => {
            interface CoerceForm { age: string }
            const data: CoerceForm = { age: '' };
            const { valid, data: out } = await validateObject(data, {
                age: { coerce: 'number' },
            });
            expect(valid).toBe(true);
            expect(out.age).toBe('');
        });
    });

    describe('coerce on the reactive path (@Validate)', () => {
        function makeStoreComponent<T extends new (...args: any[]) => any>(
            Klass: T,
            initialValues: Record<string, any> = {},
        ): InstanceType<T> & {
            getProperty(name: string): any;
            setProperty(name: string, value: any): void;
            requestUpdate(): void;
            isServer: boolean;
        } {
            const comp = new Klass() as any;
            const store: Record<string, any> = { errors: {}, ...initialValues };
            comp.getProperty = (name: string) => store[name];
            comp.setProperty = (name: string, value: any) => { store[name] = value; };
            comp.requestUpdate = vi.fn();
            comp.isServer = false;
            return comp;
        }

        it('validates with coercion but leaves the store value untouched', async () => {
            class CoerceComponent {
                @Validate({
                    rules: { age: { coerce: 'number', min: 18 } },
                    config: { trigger: 'all', runOn: 'both' },
                })
                form: any;
            }
            const comp = makeStoreComponent(CoerceComponent, { form: { age: '20' } });
            const valid = await validateProperty(comp, 'form.age');
            expect(valid).toBe(true);
            expect(comp.getProperty('form').age).toBe('20');
            expect(typeof comp.getProperty('form').age).toBe('string');
        });

        it('fails validation when coercion produces NaN', async () => {
            class CoerceComponent {
                @Validate({
                    rules: { age: { coerce: 'number' } },
                    config: { trigger: 'all', runOn: 'both' },
                })
                form: any;
            }
            const comp = makeStoreComponent(CoerceComponent, { form: { age: 'abc' } });
            const valid = await validateProperty(comp, 'form.age');
            expect(valid).toBe(false);
            expect(comp.getProperty('form').age).toBe('abc');
        });
    });

    describe('flattenRuleTree', () => {
        it('flattens a nested rule tree into dot-path keys', () => {
            const out = flattenRuleTree({
                email: { required: true, email: true },
                address: { zip: { required: true, pattern: /^\d{5}$/ } },
            }, 'form');
            expect(out).toEqual({
                'form.email': { required: true, email: true },
                'form.address.zip': { required: true, pattern: /^\d{5}$/ },
            });
        });

        it('flattens with no prefix (relative keys) at the root', () => {
            const out = flattenRuleTree({
                name: { required: true },
                address: { city: { required: true } },
            }, '');
            expect(out).toEqual({
                name: { required: true },
                'address.city': { required: true },
            });
        });

        it('keeps a RegExp pattern value on a leaf rule (not treated as a group)', () => {
            const out = flattenRuleTree({
                code: { required: true, pattern: /^[a-z]+$/ },
            }, 'form');
            expect(out['form.code']).toEqual({ required: true, pattern: /^[a-z]+$/ });
            expect(out['form.code.required']).toBeUndefined();
            expect(out['form.code.pattern']).toBeUndefined();
        });

        it('treats an array-valued field as a leaf rule (no element recursion)', () => {
            const out = flattenRuleTree({
                tags: { required: true, minLength: 1 },
            }, 'form');
            expect(out['form.tags']).toEqual({ required: true, minLength: 1 });
        });

        it('skips null/undefined optional slots', () => {
            const out = flattenRuleTree({
                email: { required: true },
                name: undefined,
                address: null,
            }, 'form');
            expect(out).toEqual({ 'form.email': { required: true } });
        });

        it('recurses at arbitrary depth', () => {
            const out = flattenRuleTree({
                a: { b: { c: { required: true } } },
            }, 'form');
            expect(out).toEqual({ 'form.a.b.c': { required: true } });
        });

        it('preserves function values (custom/customAsync) on a leaf rule', () => {
            const fn = async () => true;
            const out = flattenRuleTree({
                code: { customAsync: fn, message: 'bad' },
            }, 'form');
            expect(out['form.code']).toEqual({ customAsync: fn, message: 'bad' });
        });
    });

    describe('getError / hasError', () => {
        function makeComponent<T extends new (...args: any[]) => any>(
            Klass: T,
            initialValues: Record<string, any> = {},
        ): InstanceType<T> & {
            getProperty(name: string): any;
            setProperty(name: string, value: any): void;
        } {
            const comp = new Klass() as any;
            const store: Record<string, any> = { ...initialValues };
            comp.getProperty = (name: string) => store[name];
            comp.setProperty = (name: string, value: any) => { store[name] = value; };
            return comp;
        }

        class FlatErrorComponent {
            @Validate({
                rules: {
                    email: { required: true, email: true, message: 'Bad email' },
                    address: { zip: { required: true, message: 'Bad ZIP' } },
                },
                config: { trigger: 'all', runOn: 'both' },
            })
            form: any;
        }

        it('reads a top-level field from flat-keyed errors', () => {
            const comp = makeComponent(FlatErrorComponent, {
                errors: { 'form.email': 'Bad email' },
            });
            expect(getError(comp, 'form.email')).toBe('Bad email');
            expect(hasError(comp, 'form.email')).toBe(true);
        });

        it('reads a flat dot-path key written by @Validate (regression)', () => {
            const comp = makeComponent(FlatErrorComponent, {
                errors: { 'form.address.zip': 'Bad ZIP' },
            });
            expect(getError(comp, 'form.address.zip')).toBe('Bad ZIP');
            expect(hasError(comp, 'form.address.zip')).toBe(true);
        });

        it('reads a nested field from a nested errors object (getFormData/validateObject shape)', () => {
            const comp = makeComponent(FlatErrorComponent, {
                errors: { address: { zip: 'Bad ZIP' }, email: 'Bad email' },
            });
            expect(getError(comp, 'address.zip')).toBe('Bad ZIP');
            expect(getError(comp, 'email')).toBe('Bad email');
            expect(hasError(comp, 'address.zip')).toBe(true);
        });

        it('reads deeply nested fields across multiple levels', () => {
            const comp = makeComponent(FlatErrorComponent, {
                errors: { a: { b: { c: 'deep error' } } },
            });
            expect(getError(comp, 'a.b.c')).toBe('deep error');
            expect(hasError(comp, 'a.b.c')).toBe(true);
        });

        it('returns undefined (and hasError false) for an unknown field', () => {
            const comp = makeComponent(FlatErrorComponent, {
                errors: { email: 'Bad email' },
            });
            expect(getError(comp, 'missing')).toBeUndefined();
            expect(hasError(comp, 'missing')).toBe(false);
        });

        it('returns undefined for an unknown nested path (does not throw)', () => {
            const comp = makeComponent(FlatErrorComponent, {
                errors: { address: { zip: 'Bad ZIP' } },
            });
            expect(getError(comp, 'address.city')).toBeUndefined();
            expect(hasError(comp, 'address.city')).toBe(false);
        });

        it('returns undefined for a parent node (no string leaf to return)', () => {
            const comp = makeComponent(FlatErrorComponent, {
                errors: { address: { zip: 'Bad ZIP' } },
            });
            expect(getError(comp, 'address')).toBeUndefined();
            expect(hasError(comp, 'address')).toBe(false);
        });

        it('handles an empty string error as "no error"', () => {
            const comp = makeComponent(FlatErrorComponent, {
                errors: { email: '' },
            });
            expect(getError(comp, 'email')).toBe('');
            expect(hasError(comp, 'email')).toBe(false);
        });

        it('handles undefined / missing errors property gracefully', () => {
            const comp = makeComponent(FlatErrorComponent, {});
            expect(getError(comp, 'anything')).toBeUndefined();
            expect(hasError(comp, 'anything')).toBe(false);
        });
    });
});
