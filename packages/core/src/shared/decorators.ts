import './metadata';
import type { MiddlewareHandler, Context } from 'hono';
import { isServer } from './environment';
import { validateRpcByteLimit, validateServerMethodTimeout } from './server-method-metadata';
import { validateServerUpload, type ServerUploadOptions } from './upload-stream';
import { CossackOptions } from './cossack';
import { createRef } from './ref';
import { ValidationRule, ValidationConfig, ValidationRulesStore, StoreRuleMap, setValidationRules, flattenRuleTree } from './validation';
import type { ServiceClass } from './container';
import type { ArgsSchema, InputSchema, InputOf } from './input-schema';
import type { ServerActionAuthorizer } from './action-authorization';

export type Middleware = MiddlewareHandler;
export type CossackTransport = 'http' | 'sse' | 'websocket';

export interface PageOptions {
  middlewares?: Middleware[];
  channels?: string[];
  /** Services that this layout creates and shares with the pages in it. */
  services?: ServiceClass[];
  transport?: CossackTransport;
  ssg?: boolean | SsgOptions;
  /** Keeps the state of a `websocket` page in storage. */
  stateful?: boolean;
  /** Raise it when saved state no longer fits the component. Default: 1. */
  stateVersion?: number;
  /** Changes state that another `stateVersion` saved. Without it, or if it returns nothing, the page starts again with `init()`. */
  migrateState?: (state: Record<string, unknown>, savedVersion: number) => Record<string, unknown> | undefined;
  /** Accept form posts from other sites, such as an OAuth `form_post` callback. Default: false. */
  allowCrossSiteForms?: boolean;
  /** The key of the shared state a request connects to. The server computes it for each connection. */
  scope?: (c: Context) => string | Promise<string>;
}

export interface SsgOptions {
  enabled?: boolean;
  generateStaticParams?: () => Promise<Record<string, string>[]>;
}

function checkTransport({ transport }: PageOptions): void {
  if (transport !== undefined && !['http', 'sse', 'websocket'].includes(transport)) {
    throw Object.assign(new Error(`[Cossack] Unknown transport ${JSON.stringify(transport)}. Use 'http', 'sse' or 'websocket'.`),
      { code: 'COSSACK_ROUTE_TRANSPORT_INVALID' });
  }
}

export function Page(options: PageOptions = {}): ClassDecorator {
  checkTransport(options);
  if (Object.prototype.hasOwnProperty.call(options, 'route')) {
    throw Object.assign(new Error('[Cossack] PageOptions.route is not supported. Define the URL through the component file path under src/pages.'),
      { code: 'COSSACK_ROUTE_ALIAS_UNSUPPORTED' });
  }
  return (target: object) => {
    const existingOptions = Reflect.hasOwnMetadata('page:options', target)
      ? Reflect.getOwnMetadata('page:options', target)
      : {};

    const mergedOptions: PageOptions = {
      transport: 'http',
      ...existingOptions,
      ...options,
    };

    if (mergedOptions.channels && !mergedOptions.channels.includes('global')) {
      mergedOptions.channels.unshift('global');
    } else if (!mergedOptions.channels) {
      mergedOptions.channels = ['global'];
    }
    Reflect.defineMetadata('page:options', mergedOptions, target);
  };
}

/** Without `transport`, a component uses the connection of the page or layout that holds it. */
export function Component(options: PageOptions = {}): ClassDecorator {
  checkTransport(options);
  if (Object.prototype.hasOwnProperty.call(options, 'route')) {
    throw Object.assign(new Error('[Cossack] PageOptions.route is not supported. Define the URL through the component file path under src/pages.'),
      { code: 'COSSACK_ROUTE_ALIAS_UNSUPPORTED' });
  }
  return (target: object) => {
    const existingOptions = Reflect.hasOwnMetadata('page:options', target)
      ? Reflect.getOwnMetadata('page:options', target)
      : {};
    const mergedOptions: PageOptions = { ...existingOptions, ...options };
    if (mergedOptions.channels && !mergedOptions.channels.includes('global')) {
      mergedOptions.channels.unshift('global');
    } else if (!mergedOptions.channels) {
      mergedOptions.channels = ['global'];
    }
    Reflect.defineMetadata('page:options', mergedOptions, target);
  };
}

const noop = () => {};

/** Check the values, because a store field can have the name of a rule, such as `required`. */
function isValidationRuleMap(rules: Record<string, unknown>): boolean {
    const values = Object.values(rules);
    if (values.length === 0) return false;
    return values.some(v =>
        v !== null
        && typeof v === 'object'
        && !(v instanceof RegExp),
    );
}

export interface ServerOptions {
  channel?: string;
  /** Validates calls from the browser. A direct call on the server skips it. */
  input?: InputSchema<any, any>;
  /** Runs on the server after `input` and before the method. */
  authorize?: ServerActionAuthorizer<any>;
  /** Milliseconds. The server can still finish the work after a timeout. */
  timeout?: number;
  /** Bytes of the JSON response. Default: `rpc.maxResponseBytes`, or 1 MiB. At most 16 MiB. */
  maxResponseBytes?: number;
  /** Read the file as a stream instead of holding it in memory. HTTP and SSE calls only. */
  upload?: ServerUploadOptions;
  serverResource?: boolean;
  rpc?: false;
}

export interface ServerInputDecorator<S extends InputSchema<any, any>> {
  (target: object, propertyKey: string | symbol, descriptor: TypedPropertyDescriptor<(value: InputOf<S>) => any>): void;
  <Key extends string | symbol>(target: Record<Key, (value: InputOf<S>) => any>, propertyKey: Key): void;
}

export interface ServerArgsDecorator<S extends ArgsSchema<any, any>> {
  (target: object, propertyKey: string | symbol, descriptor: TypedPropertyDescriptor<(...args: InputOf<S>) => any>): void;
  <Key extends string | symbol>(target: Record<Key, (...args: InputOf<S>) => any>, propertyKey: Key): void;
}

export function Server<S extends ArgsSchema<any, any>>(options: Omit<ServerOptions, 'input' | 'authorize'> & { input: S; authorize?: ServerActionAuthorizer<InputOf<S>> }): ServerArgsDecorator<S>;
export function Server<S extends InputSchema<any, any>>(options: Omit<ServerOptions, 'input' | 'authorize'> & { input: S; authorize?: ServerActionAuthorizer<InputOf<S>> }): ServerInputDecorator<S>;
export function Server(options?: Omit<ServerOptions, 'input'> & { input?: never }): any;
export function Server(options: ServerOptions = {}): any {
  return registerServer(options);
}

function registerServer(options: ServerOptions): any {
  const timeout = validateServerMethodTimeout(options.timeout);
  const maxResponseBytes = validateRpcByteLimit(options.maxResponseBytes, 'Server method maxResponseBytes');
  const upload = validateServerUpload(options.upload);
  return (target: any, propertyKey: string | symbol, descriptor?: PropertyDescriptor) => {
    if (options.rpc === false || (descriptor && typeof descriptor.value !== 'function')) return;
    const serverMethods = Reflect.hasOwnMetadata('cossack:server-methods', target.constructor)
      ? Reflect.getOwnMetadata('cossack:server-methods', target.constructor)
      : {};

    serverMethods[propertyKey] = {
      channel: options.channel || 'global',
      ...(Object.hasOwn(options, 'input') ? { input: options.input } : {}),
      ...(Object.hasOwn(options, 'authorize') ? { authorize: options.authorize } : {}),
      ...(timeout === undefined ? {} : { timeout }),
      ...(maxResponseBytes === undefined ? {} : { maxResponseBytes }),
      ...(upload === undefined ? {} : { upload }),
      ...(options.serverResource ? { serverResource: true } : {}),
    };
    Reflect.defineMetadata('cossack:server-methods', serverMethods, target.constructor);
  };
}

export interface ClientOptions {
  channel?: string;
}

export function Client(options: ClientOptions = {}): any {
  return (target: any, propertyKey: string | symbol, descriptor?: PropertyDescriptor) => {
    const metadataStoreKey = 'cossack:client-methods';
    const existingMetadata = Reflect.hasOwnMetadata(metadataStoreKey, target.constructor)
      ? Reflect.getOwnMetadata(metadataStoreKey, target.constructor)
      : {};

    existingMetadata[propertyKey] = isServer
      ? { channel: options.channel || 'global' }
      : true;

    Reflect.defineMetadata(metadataStoreKey, existingMetadata, target.constructor);

    if (descriptor) {
      if (isServer) descriptor.value = noop;
      return descriptor;
    }
    if (isServer) {
      Object.defineProperty(target, propertyKey, {
        get: () => noop,
        set: noop,
        enumerable: true,
        configurable: true,
      });
    }
  };
}

export interface StateOptions {
  channel?: string;
  /** Start with the value from `flash()`. `true` uses the property name as the key. */
  flash?: boolean | string;
  /** Start with the value from `flashInput()`. `true` uses the property name as the key. */
  old?: boolean | string;
  /** `false` keeps the field out of server calls. The method then sees its initial value. */
  send?: boolean;
  /** The browser can read the field, but it cannot change the value that server methods get. */
  locked?: boolean;
}

function callOptions(options: { send?: boolean; locked?: boolean }, field: string): { send?: false; locked?: true } {
  if (options.locked && options.send === false) throw new Error(`[Cossack] '${field}' cannot have both locked: true and send: false.`);
  return { ...(options.send === false ? { send: false } : {}), ...(options.locked ? { locked: true } : {}) };
}

export function State(options: StateOptions = {}): PropertyDecorator {
  return (target: any, propertyKey: string | symbol) => {
    const stateProperties = Reflect.hasOwnMetadata('cossack:state', target.constructor)
      ? Reflect.getOwnMetadata('cossack:state', target.constructor)
      : {};

    stateProperties[propertyKey] = {
      channel: options.channel || 'global',
      flash: options.flash,
      old: options.old,
      ...callOptions(options, `${target.constructor.name}.${String(propertyKey)}`),
    };
    Reflect.defineMetadata('cossack:state', stateProperties, target.constructor);
  };
}

/** State that stays in the browser. */
export function ClientState(): PropertyDecorator {
  return (target: any, propertyKey: string | symbol) => {
    const clientStateProperties = Reflect.hasOwnMetadata('cossack:client-state', target.constructor)
      ? Reflect.getOwnMetadata('cossack:client-state', target.constructor)
      : new Set();

    (clientStateProperties as Set<string | symbol>).add(propertyKey);
    Reflect.defineMetadata('cossack:client-state', clientStateProperties, target.constructor);
  };
}

export interface StoreOptions {
  channel?: string;
  flash?: boolean | string;
  old?: boolean | string;
  send?: boolean;
  locked?: boolean;
}

/** State that also reacts to nested changes, such as `this.form.address.zip = x`. */
export function Store(options: StoreOptions = {}): PropertyDecorator {
  return (target: any, propertyKey: string | symbol) => {
    const storeProperties = Reflect.hasOwnMetadata('cossack:store', target.constructor)
      ? Reflect.getOwnMetadata('cossack:store', target.constructor)
      : {};

    storeProperties[propertyKey] = {
      channel: options.channel || 'global',
      flash: options.flash,
      old: options.old,
      ...callOptions(options, `${target.constructor.name}.${String(propertyKey)}`),
    };
    Reflect.defineMetadata('cossack:store', storeProperties, target.constructor);
  };
}

/** A `@Store` that stays in the browser. */
export function ClientStore(): PropertyDecorator {
  return (target: any, propertyKey: string | symbol) => {
    const clientStoreProperties = Reflect.hasOwnMetadata('cossack:client-store', target.constructor)
      ? Reflect.getOwnMetadata('cossack:client-store', target.constructor)
      : new Set();

    (clientStoreProperties as Set<string | symbol>).add(propertyKey);
    Reflect.defineMetadata('cossack:client-store', clientStoreProperties, target.constructor);
  };
}

export interface ValidateDecoratorOptions {
  rules?: ValidationRule | StoreRuleMap;
  config?: ValidationConfig;
}

/** Validates a field. For a store, use `storeRules<T>()` to write rules for its fields. */
export function Validate(options: ValidateDecoratorOptions = {}): PropertyDecorator {
  return (target: any, propertyKey: string | symbol) => {
    const propertyName = String(propertyKey);

    const existingRules = Reflect.hasOwnMetadata('cossack:validation', target.constructor)
      ? Reflect.getOwnMetadata('cossack:validation', target.constructor)
      : {};

    const config = {
      trigger: 'all',
      runOn: 'both',
      errorProperty: 'errors',
      ...options.config,
    };

    const rules = options.rules as Record<string, ValidationRule> | ValidationRule | undefined;

    const isRuleMap = !!(rules && typeof rules === 'object' && isValidationRuleMap(rules as Record<string, unknown>));

    if (isRuleMap) {
      const flatRules = flattenRuleTree(rules, propertyName);
      for (const [fullPath, pathRules] of Object.entries(flatRules)) {
        const existingPathRules = existingRules[fullPath]?.rules || {};
        existingRules[fullPath] = {
          rules: { ...existingPathRules, ...pathRules },
          config,
        };
      }
    } else {
      const existingPropertyRules = existingRules[propertyName]?.rules || {};
      const mergedRules = { ...existingPropertyRules, ...(rules as ValidationRule) };
      existingRules[propertyName] = {
        rules: mergedRules,
        config,
      };
    }

    Reflect.defineMetadata('cossack:validation', existingRules, target.constructor);

    const validatedProperties = Reflect.hasOwnMetadata('cossack:validated-properties', target.constructor)
      ? Reflect.getOwnMetadata('cossack:validated-properties', target.constructor)
      : new Set<string>();

    (validatedProperties as Set<string>).add(propertyName);
    Reflect.defineMetadata('cossack:validated-properties', validatedProperties, target.constructor);
  };
}

export function Ref(): PropertyDecorator {
  return (target: any, propertyKey: string | symbol) => {
    const privateKey = Symbol(String(propertyKey));

    Object.defineProperty(target, propertyKey, {
      get: function() {
        if (!this[privateKey]) {
          this[privateKey] = createRef();
        }
        return this[privateKey];
      },
      set: function(val) {
        this[privateKey] = val;
      },
      enumerable: true,
      configurable: true
    });
  };
}


export type HTMLElementEventName =
  | 'click'
  | 'dblclick'
  | 'mousedown'
  | 'mouseup'
  | 'mouseover'
  | 'mouseenter'
  | 'mouseleave'
  | 'mousemove'
  | 'keydown'
  | 'keyup'
  | 'keypress'
  | 'input'
  | 'change'
  | 'submit'
  | 'reset'
  | 'focus'
  | 'blur'
  | 'scroll'
  | 'wheel'
  | 'contextmenu'
  | 'drag'
  | 'dragstart'
  | 'dragend'
  | 'drop'
  | 'touchstart'
  | 'touchmove'
  | 'touchend';

export type DocumentEventName =
  | 'keydown'
  | 'keyup'
  | 'keypress'
  | 'click'
  | 'mousedown'
  | 'mouseup'
  | 'mousemove'
  | 'DOMContentLoaded'
  | 'visibilitychange'
  | 'selectionchange'
  | 'scroll'
  | 'fullscreenchange';

export type WindowEventName =
  | 'resize'
  | 'scroll'
  | 'load'
  | 'beforeunload'
  | 'unload'
  | 'hashchange'
  | 'popstate'
  | 'online'
  | 'offline'
  | 'storage'
  | 'focus'
  | 'blur'
  | 'error'
  | 'message';

export function OnEvent(eventName: string): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    const eventHandlers = Reflect.getOwnMetadata('cossack:event-handlers', target.constructor) || {};
    if (!eventHandlers[eventName]) {
      eventHandlers[eventName] = [];
    }
    eventHandlers[eventName].push(propertyKey);
    Reflect.defineMetadata('cossack:event-handlers', eventHandlers, target.constructor);
    return descriptor;
  };
}

const LIFECYCLE_HOOKS: Record<string, string> = { mount: 'onMount()', 'navigate-complete': 'onNavigateComplete(pathname)' };

/** Listens on the component's own elements. */
export function On(
  eventName: HTMLElementEventName | (string & {}),
): MethodDecorator {
  if (Object.hasOwn(LIFECYCLE_HOOKS, eventName)) {
    throw new Error(`[Cossack] @On('${eventName}') is not a DOM event. Define ${LIFECYCLE_HOOKS[eventName]} instead.`);
  }
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    const domEvents = Reflect.getOwnMetadata('cossack:dom-events', target.constructor) || [];
    domEvents.push({ eventName, propertyKey });
    Reflect.defineMetadata('cossack:dom-events', domEvents, target.constructor);
    return descriptor;
  };
}

export interface EventListenerOptions {
  throttle?: number;
  debounce?: number;
}

export function OnDocument(
  eventName: DocumentEventName | (string & {}),
  options: EventListenerOptions = {},
): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    const documentEvents = Reflect.getOwnMetadata('cossack:document-events', target.constructor) || [];
    documentEvents.push({ eventName, propertyKey, options });
    Reflect.defineMetadata('cossack:document-events', documentEvents, target.constructor);
    return descriptor;
  };
}

export function OnWindow(
  eventName: WindowEventName | (string & {}),
  options: EventListenerOptions = {},
): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    const windowEvents = Reflect.getOwnMetadata('cossack:window-events', target.constructor) || [];
    windowEvents.push({ eventName, propertyKey, options });
    Reflect.defineMetadata('cossack:window-events', windowEvents, target.constructor);
    return descriptor;
  };
}

/** In the browser, runs the method `ms` milliseconds after the last call. Its return value is lost. */
export function Debounce(ms: number): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    const store = Reflect.hasOwnMetadata('cossack:debounce', target.constructor)
      ? Reflect.getOwnMetadata('cossack:debounce', target.constructor)
      : {};
    store[String(propertyKey)] = ms;
    Reflect.defineMetadata('cossack:debounce', store, target.constructor);
    return descriptor;
  };
}

/** In the browser, runs the method at most once in `ms` milliseconds. */
export function Throttle(ms: number): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    const store = Reflect.hasOwnMetadata('cossack:throttle', target.constructor)
      ? Reflect.getOwnMetadata('cossack:throttle', target.constructor)
      : {};
    store[String(propertyKey)] = ms;
    Reflect.defineMetadata('cossack:throttle', store, target.constructor);
    return descriptor;
  };
}

/** Keeps the method on both the server and the client, without an RPC call. */
export function Shared(): MethodDecorator {
    return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
        Reflect.defineMetadata('cossack:shared', true, target, propertyKey);

        return descriptor;
    };
}

export function Optimistic(actionName: string): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    const optimisticHandlers = Reflect.getOwnMetadata('cossack:optimistic-handlers', target.constructor) || {};
    optimisticHandlers[actionName] = propertyKey;
    Reflect.defineMetadata('cossack:optimistic-handlers', optimisticHandlers, target.constructor);
    return descriptor;
  };
}

export interface TaskOptions<Host = any> {
    /** Run only when one of these fields changes, such as `user` or `form.address.zip`. */
    track?: readonly import('./task').TaskDependencyPath<Host>[];
}

/** A returned function runs before the next run and when the component is destroyed. */
export type TaskMethod<Values extends object = Record<string, unknown>> = (signal: AbortSignal, task: import('./task').TaskContext<Values>) =>
    void | (() => void | Promise<void>) | Promise<void | (() => void | Promise<void>)>;

export interface TaskRegistration {
    propertyKey: string | symbol;
    track?: readonly (string | symbol)[];
}

function registerTask(
    metadataKey: string,
    target: object,
    propertyKey: string | symbol,
    descriptor: PropertyDescriptor,
    options: TaskOptions,
): PropertyDescriptor {
    const tasks: TaskRegistration[] =
        Reflect.getOwnMetadata(metadataKey, target.constructor) || [];
    tasks.push({ propertyKey, track: options.track });
    Reflect.defineMetadata(metadataKey, tasks, target.constructor);
    return descriptor;
}

/** Runs before each render, on the server and in the browser. */
export function Task<Host = any>(options: TaskOptions<Host> = {}): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    return registerTask('cossack:tasks', target, propertyKey, descriptor, options);
  };
}

/** A `@Task` for the server only. The build removes it from the browser bundle. */
export function ServerTask<Host = any>(options: TaskOptions<Host> = {}): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    return registerTask('cossack:server-tasks', target, propertyKey, descriptor, options);
  };
}

/** A `@Task` for the browser only. */
export function ClientTask<Host = any>(options: TaskOptions<Host> = {}): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    return registerTask('cossack:client-tasks', target, propertyKey, descriptor, options);
  };
}

export interface VisibleTaskOptions {
    strategy?: 'intersection-observer' | 'document-ready';
    threshold?: number;
    selector?: string;
}

/** With the `document-ready` strategy, both arguments are null. */
export type VisibleTaskMethod = (
    target: Element | null,
    entry: IntersectionObserverEntry | null,
) => void | (() => void);

export function VisibleTask(options: VisibleTaskOptions = {}): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    const visibleTasks = Reflect.getOwnMetadata('cossack:visible-tasks', target.constructor) || [];
    visibleTasks.push({ propertyKey, options });
    Reflect.defineMetadata('cossack:visible-tasks', visibleTasks, target.constructor);
    return descriptor;
  };
}

export function PreventNavigation(): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    Reflect.defineMetadata('cossack:prevent-navigation', propertyKey, target.constructor);
    return descriptor;
  };
}

export function createTypedDecorators<T extends CossackOptions>() {
  type Channel = T['Channels'] | 'global';
  function typedServer<S extends InputSchema<any, any>>(options: Omit<ServerOptions, 'input' | 'authorize' | 'channel'> & {
    channel?: Channel; input: S; authorize?: ServerActionAuthorizer<InputOf<S>>;
  }): ServerInputDecorator<S>;
  function typedServer(options?: Omit<ServerOptions, 'input' | 'channel'> & { channel?: Channel; input?: never }): any;
  function typedServer(options: ServerOptions = {}): any { return registerServer(options); }
  return {
    State: (options: StateOptions & { channel?: T['Channels'] | 'global' } = {}) => State(options),
    Server: typedServer,
  };
}

/** Lets a layout declare this class in `services`. */
export function Service(): ClassDecorator {
  return (target: object) => {
    Reflect.defineMetadata('cossack:service', true, target);
  };
}

/** Injects a service from the nearest layout that declares it. */
export function Inject<T>(serviceClass: ServiceClass<T>): PropertyDecorator {
  return (target: any, propertyKey: string | symbol) => {
    const injections: Map<string | symbol, ServiceClass> = Reflect.hasOwnMetadata('cossack:inject', target.constructor)
      ? new Map(Reflect.getOwnMetadata('cossack:inject', target.constructor))
      : new Map();
    injections.set(propertyKey, serviceClass);
    Reflect.defineMetadata('cossack:inject', injections, target.constructor);
  };
}
