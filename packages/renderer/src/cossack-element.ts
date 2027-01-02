import { TemplateResult, render, hydrate, html, isTemplateResult, nothing, type HydrationDiagnosticMetadata } from './cossack-html';
import { Context } from './context';
import { getFinalizedStyles } from './style-runtime';
import type { CSSResultGroup } from './css-result';

export type PropertyDeclaration = {
  type?: unknown;
  reflect?: boolean;
  state?: boolean;
};

export interface PropertyDeclarations {
  [key: string]: PropertyDeclaration;
}

export type PropertyValues = Map<string | number | symbol, unknown>;

/** A child component has no host element. Two comment nodes mark its output. */
export interface ComponentRange {
  readonly start: Comment;
  readonly end: Comment;
}

/** `Symbol.for` lets core read it without an import. @internal */
export const COMPONENT_RANGE: unique symbol = Symbol.for('@cossackframework/renderer/component-range') as any;

/** @internal */
export const getComponentRange = (instance: object): ComponentRange | undefined =>
  (instance as { [COMPONENT_RANGE]?: ComponentRange })[COMPONENT_RANGE];

/** @internal */
export const setComponentRange = (instance: object, range: ComponentRange | undefined): void => {
  (instance as { [COMPONENT_RANGE]?: ComponentRange })[COMPONENT_RANGE] = range;
};

export interface ReactiveController {
  hostConnected?(): void;
  hostDisconnected?(): void;
  hostUpdate?(): void;
  hostUpdated?(): void;
}

export interface ReactiveControllerHost {
  requestUpdate(): void;
  addController(controller: ReactiveController): void;
  removeController(controller: ReactiveController): void;
  readonly updateComplete: Promise<boolean>;
}

/** @internal */
export const instanceStack: CossackElement[] = [];

/** @internal */
export const pushCurrentInstance = (instance: CossackElement) => instanceStack.push(instance);
/** @internal */
export const popCurrentInstance = () => instanceStack.pop();

const OUTPUT_STRINGS = Object.assign(['', ''], { raw: ['', ''] }) as unknown as TemplateStringsArray;

const isEmptyOutput = (value: unknown): boolean =>
  value === null || value === undefined || value === false || value === '' || value === nothing;

const MAX_RERUNS = 25;

export class CossackElement<Props extends Record<string, any> = Record<string, any>> implements ReactiveControllerHost {
  public get hydrationMetadata(): HydrationDiagnosticMetadata | undefined { return undefined; }
  static properties: PropertyDeclarations = {};
  static readonly _isCossackElement = true;
  static components: Record<string, typeof CossackElement> = {};
  static styles?: CSSResultGroup;

  public children: unknown = null;
  public props: Props = {} as Props;

  public __parent: CossackElement | null = null;
  public _id: string = '';
  public _childCounter: number = 0;
  /** Children keep their ids between renders, so a new child skips the ids in use. */
  public _liveChildIds: Map<string, CossackElement> = new Map();

  private __committing = false;
  private __rerun = false;
  private __providedContexts?: Map<Context<unknown>, unknown>;
  private __properties?: Map<string, unknown>;
  private __updatePromise: Promise<boolean> | null = null;
  private __changedProperties: PropertyValues = new Map();
  private __renderListeners?: Set<(template: TemplateResult | unknown | null) => void>;
  
  private __controllers: Set<ReactiveController> = new Set();
  
  private __hasConnected = false;
  private __eventListeners?: Map<string, Set<EventListenerOrEventListenerObject>>;

  constructor() {
    this.initialize();
  }

  static get currentRenderingInstance(): CossackElement | null {
      return instanceStack.length > 0 ? instanceStack[instanceStack.length - 1] : null;
  }

  resetRenderState() {
      this._childCounter = 0;
  }

  addController(controller: ReactiveController) {
      this.__controllers.add(controller);
      if (this.__hasConnected && controller.hostConnected) {
          controller.hostConnected();
      }
  }

  removeController(controller: ReactiveController) {
      this.__controllers.delete(controller);
  }

  get updateComplete(): Promise<boolean> {
      return this.__updatePromise || Promise.resolve(true);
  }

  private initialize() {
     const ctor = this.constructor as typeof CossackElement;
     const props = (ctor as any).properties;
     if (props) {
        for (const [prop, options] of Object.entries(props as PropertyDeclarations)) {
            this.createProperty(prop, options);
        }
     }
  }

  private createProperty(name: string, _options: PropertyDeclaration) {
    if (Object.prototype.hasOwnProperty.call(this, name)) {
        (this.__properties ??= new Map()).set(name, (this as any)[name]);
    }

    Object.defineProperty(this, name, {
      get() {
        return this.__properties?.get(name);
      },
      set(value) {
        const oldValue = this.__properties?.get(name);
        if (oldValue !== value) {
            (this.__properties ??= new Map()).set(name, value);
            this.requestUpdate(name, oldValue);
        }
      },
      configurable: true,
      enumerable: true,
    });
  }

  provide<T>(context: Context<T>, value: T) {
      (this.__providedContexts ??= new Map()).set(context, value);
  }

  consume<T>(context: Context<T>): T | undefined {
      let parent = this.__parent;
      while (parent) {
          const provided = parent.__providedContexts;
          if (provided?.has(context)) {
              return provided.get(context) as T;
          }
          parent = parent.__parent;
      }
      return context.defaultValue;
  }

  requestUpdate(name?: string, oldValue?: unknown) {
    if (name !== undefined) {
        if (!this.__changedProperties.has(name)) {
             this.__changedProperties.set(name, oldValue);
        }
    }
    if (this.__committing) this.__rerun = true;
    if (!this.__updatePromise) {
      this.__updatePromise = this.performUpdate();
    }
    return this.__updatePromise;
  }

  protected async performUpdate() {
    await Promise.resolve();
    let rendered = false;
    for (let reruns = 0; ; reruns++) {
        this.__rerun = false;
        if (this.__updateOnce()) rendered = true;
        if (!this.__rerun) break;
        if (reruns >= MAX_RERUNS) {
            console.warn(`${this.constructor.name} changes a property in updated() on every render. Stopped after ${MAX_RERUNS} renders.`);
            break;
        }
    }
    this.__changedProperties = new Map();
    this.__updatePromise = null;
    return rendered;
  }

  private __updateOnce(): boolean {
    const changed = this.__changedProperties;
    let shouldUpdate = false;
    try {
        shouldUpdate = this.shouldUpdate(changed);
        if (shouldUpdate) {
            this.__controllers.forEach(c => c.hostUpdate && c.hostUpdate());

            this.willUpdate(changed);

            this.resetRenderState();
            pushCurrentInstance(this);

            const template = this._finalizeRenderOutput(this.render());

            this.__notifyListeners(template);

            popCurrentInstance();

            this.__changedProperties = new Map();
            this.__committing = true;
            this.updated(changed);

            this.__controllers.forEach(c => c.hostUpdated && c.hostUpdated());
        }
    } catch (e) {
        console.error('Error during update:', e);
        if (instanceStack[instanceStack.length - 1] === this) {
            popCurrentInstance();
        }
    } finally {
        this.__committing = false;
    }
    return shouldUpdate;
  }

  private __notifyListeners(template: TemplateResult | unknown | null) {
      this.__renderListeners?.forEach(listener => listener(template));
  }

  addRenderListener(listener: (template: TemplateResult | unknown | null) => void) {
      (this.__renderListeners ??= new Set()).add(listener);
  }

  removeRenderListener(listener: (template: TemplateResult | unknown | null) => void) {
      this.__renderListeners?.delete(listener);
  }

  public _getStyleScopeId(): string | undefined {
      return getFinalizedStyles(this.constructor as typeof CossackElement)?.scopeId;
  }

  public _finalizeRenderOutput(value: TemplateResult | unknown | null): TemplateResult | unknown | null {
      const styles = getFinalizedStyles(this.constructor as typeof CossackElement);
      this._claimTemplateOwnership(value, styles?.scopeId);
      if (!styles || styles.cssText === '' || isEmptyOutput(value)) return value;
      if (isTemplateResult(value) && value.__cossackOwner === this) return value;
      const wrapped = new TemplateResult(OUTPUT_STRINGS, [value]);
      wrapped.__cossackOwner = this;
      wrapped.__cossackScope = styles.scopeId;
      return wrapped;
  }

  private _claimTemplateOwnership(value: unknown, scopeId?: string): void {
      if (!value || typeof value !== 'object') return;
      if ((value as any)._type === 'COMPONENT') {
          const component = value as any;
          component.parent = this;
          this._claimTemplateOwnership(component.children, scopeId);
          return;
      }
      if (isTemplateResult(value)) {
          if (value.__cossackOwner && value.__cossackOwner !== this) return;
          value.__cossackOwner = this;
          value.__cossackScope = scopeId;
          for (const nested of value.values) this._claimTemplateOwnership(nested, scopeId);
          return;
      }
      if (Array.isArray(value)) {
          for (const nested of value) this._claimTemplateOwnership(nested, scopeId);
      }
  }

  mount(container: HTMLElement, hydrateFirst = false) {
      this._frameworkAttachRenderRoot(container, () => true, hydrateFirst);
      this.requestUpdate();
  }

  _frameworkAttachRenderRoot(container: HTMLElement, isCurrent: () => boolean, hydrateFirst = false): () => void {
      let firstRender = hydrateFirst;
      const listener = (template: TemplateResult | unknown | null) => {
          if (!isCurrent()) return;
          const result = isTemplateResult(template) ? template : html`${template}`;
          if (firstRender) {
              firstRender = false;
              hydrate(result, container, (import.meta as any).env?.DEV ? this.hydrationMetadata : undefined);
          } else {
              render(result, container);
          }
      };
      this.addRenderListener(listener);
      return () => this.removeRenderListener(listener);
  }

  addEventListener(type: string, callback: EventListenerOrEventListenerObject | null, _options?: boolean | AddEventListenerOptions) {
      if (!callback) return;
      const byType = this.__eventListeners ??= new Map();
      let listeners = byType.get(type);
      if (!listeners) byType.set(type, listeners = new Set());
      listeners.add(callback);
  }

  removeEventListener(type: string, callback: EventListenerOrEventListenerObject | null, _options?: boolean | EventListenerOptions) {
      if (!callback) return;
      const listeners = this.__eventListeners?.get(type);
      if (listeners) {
          listeners.delete(callback);
      }
  }

  dispatchEvent(event: Event): boolean {
      const listeners = this.__eventListeners?.get(event.type);
      if (listeners) {
          listeners.forEach(listener => {
              if (typeof listener === 'function') {
                  listener.call(this, event);
              } else {
                  listener.handleEvent(event);
              }
          });
      }
      return !event.defaultPrevented;
  }

  shouldUpdate(_changedProperties: PropertyValues): boolean {
    return true;
  }

  willUpdate(_changedProperties: PropertyValues) {}

  render(): TemplateResult | null {
    return null;
  }

  updated(_changedProperties: PropertyValues) {}

  connectedCallback() {
      this.__hasConnected = true;
      this.__controllers.forEach(c => c.hostConnected && c.hostConnected());
  }
  
  disconnectedCallback() {
      this.__hasConnected = false;
      this.__controllers.forEach(c => c.hostDisconnected && c.hostDisconnected());
  }
}
