import { stringifyWire } from './wire';
import type { Cossack } from './cossack';
import type { User } from './user';
import type { SerializedComponentState } from './component-types';
import type { PageOptions } from './decorators';
import { DurableObjectRuntime } from './runtimes/durable-object';
import './metadata';
import { snapshotSocketRequest, socketRequestContext, type RealtimeOwnerKind, type SocketPeerAttachment } from './socket-context';
import type { Context } from 'hono';
import { rpcCancellations } from './rpc-stream';
import { closeUnauthorizedSocket } from './socket-delivery';
import { logRuntimeFailure } from './server-diagnostics';

export interface DurableObjectComponentRequest {
    componentPath: string;
    page: string;
    params: Record<string, string>;
    scopeKey?: string;
    owner?: RealtimeOwnerKind;
    context: Context;
    user?: User;
    initialState?: SerializedComponentState;
}

export abstract class CossackDurableObject {
    state: DurableObjectState;
    componentInstance?: Cossack;
    runtime?: DurableObjectRuntime;
    env: any;
    private componentInitialization?: Promise<void>;

    constructor(state: DurableObjectState, env: any) {
        this.state = state;
        this.env = env;
        this.state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }

    /** One operation runs at a time. A waiting caller then runs its own operation. */
    private async initializeComponent(operation: () => Promise<void>): Promise<void> {
        while (this.componentInitialization) await this.componentInitialization;
        const pending = Promise.resolve().then(operation);
        this.componentInitialization = pending;
        try { await pending; }
        finally { if (this.componentInitialization === pending) this.componentInitialization = undefined; }
    }

    private async disposeComponent(component: Cossack): Promise<void> {
        try { await component.destroyAsync(); }
        catch (error) { logRuntimeFailure({ runtime: 'cloudflare' }, 'component-cleanup', 'COSSACK_COMPONENT_CLEANUP_FAILED', error); }
    }

    private publishComponent(component: Cossack): void {
        const pageOptions: PageOptions | undefined = Reflect.getMetadata('page:options', component.constructor);
        const runtime = new DurableObjectRuntime(component, this.state, pageOptions?.stateful === true, this.env,
            (client, attachment, operation) => this.authorizeWebSocketPeer(client, attachment, operation));
        this.runtime = runtime;
        this.componentInstance = component;
    }

    private async loadComponent(componentPath: string): Promise<(new () => Cossack) | undefined> {
        const Component = (await this.getComponentRegistry(componentPath)).get(componentPath);
        if (Component) return Component;
        logRuntimeFailure({ runtime: 'cloudflare' }, 'initialization');
        this.state.getWebSockets().forEach(ws => ws.close(1011, 'Component not found'));
        return undefined;
    }

    private async createAndBootstrapComponent(request: DurableObjectComponentRequest): Promise<Cossack | undefined> {
        const Component = await this.loadComponent(request.componentPath);
        return Component && this.createComponent(Component, request);
    }

    /** Builds the component without calling `init()`. */
    protected async createComponent(Component: new () => Cossack, request: DurableObjectComponentRequest): Promise<Cossack> {
        const component = new Component();
        component.__cossack_rpcOwner = request.componentPath;
        try {
            await component.bootstrap({ context: request.context, user: request.user, env: this.env, page: request.page,
                skipInit: true, initialState: request.initialState });
        } catch (error) { await this.disposeComponent(component); throw error; }
        return component;
    }

    /** Runs an operation that belongs to no request. The framework adds the settings of the application. */
    protected withSettings<T>(operation: () => Promise<T>): Promise<T> {
        return operation();
    }

    private async ensureComponentInstance(): Promise<void> {
        if (this.componentInstance) return;
        await this.initializeComponent(() => this.withSettings(async () => {
            if (this.componentInstance) return;
            const stored = await this.state.storage.get(['stateful', 'componentPath', 'url', 'params', 'scopeKey', 'componentState', 'stateVersion']);
            if (stored.get('stateful') !== true) return;
            const componentPath = stored.get('componentPath') as string | undefined;
            const url = stored.get('url') as string | undefined;
            if (!componentPath || !url) return;
            const params = stored.get('params') as Record<string, string> || {};
            const Component = await this.loadComponent(componentPath);
            if (!Component) return;
            const initialState = await this.readSavedState(Component, stored);
            if (!initialState) return;
            // Assigning the stored state through setters would broadcast it and save it again.
            const component = await this.createComponent(Component, {
                componentPath, page: url, params, scopeKey: stored.get('scopeKey') as string | undefined,
                context: socketRequestContext({ url: new URL(url, 'https://cossack.invalid').href, params, headers: [] }, this.env, undefined),
                initialState,
            });
            try {
                component._render();
                this.publishComponent(component);
            } catch (error) { await this.disposeComponent(component); throw error; }
        }));
    }

    /** Returns nothing if the saved state does not fit the component. The next request then starts it again. */
    private async readSavedState(Component: new () => Cossack, stored: Map<string, unknown>): Promise<SerializedComponentState | undefined> {
        const saved = stored.get('componentState') as SerializedComponentState | undefined ?? { public: {} };
        const options: PageOptions | undefined = Reflect.getMetadata('page:options', Component);
        const stateVersion = options?.stateVersion ?? 1;
        const savedVersion = stored.get('stateVersion') as number | undefined ?? 1;
        if (savedVersion === stateVersion) return saved;
        const migrated = options?.migrateState?.(structuredClone(saved.public), savedVersion);
        if (!migrated) {
            await this.state.storage.delete(['stateful', 'componentState', 'stateVersion']);
            return undefined;
        }
        const componentState = { ...saved, public: migrated };
        await this.state.storage.put({ componentState, stateVersion });
        return componentState;
    }

    private async startComponent(request: DurableObjectComponentRequest, search: string): Promise<void> {
        const component = await this.createAndBootstrapComponent(request);
        if (!component) return;
        try {
            await component.init();
            component._render();
            const options: PageOptions | undefined = Reflect.getMetadata('page:options', component.constructor);
            if (options?.stateful === true) {
                const { componentPath, page, params, scopeKey } = request;
                await this.state.storage.put({ componentPath, url: `${page}${search}`, params,
                    ...(scopeKey === undefined ? {} : { scopeKey }),
                    componentState: component.getInitialState(), stateVersion: options.stateVersion ?? 1, stateful: true });
            }
            this.publishComponent(component);
        } catch (error) { await this.disposeComponent(component); throw error; }
    }

    /** Cloudflare removes an idle object from memory and keeps its sockets open. */
    private async wakeComponent(ws: WebSocket): Promise<boolean> {
        const peer = ws.deserializeAttachment() as SocketPeerAttachment | null;
        if (!peer?.request || !peer.componentPath) return true;
        const { componentPath, scopeKey, owner, request: { url: address, params } } = peer;
        const url = new URL(address);
        const page = url.searchParams.get('pathname');
        if (!page) return true;
        let started = false;
        const authorized = await this.authorizeWebSocketPeer(ws, peer, context => this.initializeComponent(async () => {
            if (this.componentInstance) return;
            await this.startComponent({ componentPath, page, params, scopeKey, owner, context, user: context.get('user') }, url.search);
            started = !!this.componentInstance;
        }));
        if (!authorized) {
            closeUnauthorizedSocket(ws);
            return false;
        }
        if (started && owner !== undefined && owner !== 'page') this.runtime!.broadcastState(this.componentInstance!.getInitialState().public);
        return true;
    }

    async fetch(request: Request) {
        const url = new URL(request.url);

        if (request.method === 'GET' && url.pathname === '/state') {
            return this.handleStateRequest(request);
        }

        const componentPath = request.headers.get('X-Component-Path');

        if (!componentPath) {
            return new Response('Header X-Component-Path is required', { status: 400 });
        }

        let params: Record<string, string>;
        try {
            const parsed: unknown = JSON.parse(url.searchParams.get('params') || '{}');
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
                Object.values(parsed).some((value) => typeof value !== 'string')) {
                throw new TypeError('params must be a string record');
            }
            params = parsed as Record<string, string>;
        } catch {
            return new Response('Invalid WebSocket route params', { status: 400 });
        }
        const page = url.searchParams.get('pathname');

        if (!page) {
            return new Response('pathname query parameter is required for WebSocket connection', { status: 400 });
        }

        // The Worker proxy sets these headers.
        const encodedUserId = request.headers.get('X-User-ID');
        const ownerHeader = request.headers.get('X-Cossack-Realtime-Owner');
        const guardPath = request.headers.get('X-Cossack-Realtime-Guard') ?? undefined;
        let owner: RealtimeOwnerKind | undefined;
        const identityHeader = request.headers.get('X-Cossack-Realtime-Identity');
        const encodedScopeKey = request.headers.get('X-Cossack-Realtime-Scope');
        let scopeKey: string | undefined;
        const targetValidity = request.headers.get('X-Cossack-Realtime-Target-Valid');
        let targetValid = true;
        let user: User | undefined;
        let identity: unknown;
        try {
            if (encodedUserId !== null) {
                const userId = decodeURIComponent(encodedUserId);
                if (!userId) throw new TypeError('Invalid identity assertion');
                user = { id: userId } as User;
            }
            if (identityHeader) {
                if (new TextEncoder().encode(identityHeader).length > 1024) throw new TypeError('Realtime identity exceeds limits');
                identity = JSON.parse(identityHeader);
                if (!identity || typeof identity !== 'object' || Array.isArray(identity) ||
                    (identity as any).version !== 1 || typeof (identity as any).provider !== 'string' || !('data' in (identity as any))) {
                    throw new TypeError('Invalid realtime identity');
                }
            }
            if (encodedScopeKey !== null) scopeKey = decodeURIComponent(encodedScopeKey);
            if (scopeKey !== undefined && (!scopeKey || scopeKey.length > 2048)) throw new TypeError('Invalid realtime scope');
            if (targetValidity !== null) {
                if (targetValidity !== 'true' && targetValidity !== 'false') throw new TypeError('Invalid realtime target status');
                targetValid = targetValidity === 'true';
            }
            if (ownerHeader !== null) {
                if (ownerHeader !== 'page' && ownerHeader !== 'layout' && ownerHeader !== 'component') throw new TypeError('Invalid realtime owner');
                owner = ownerHeader;
            }
            if (guardPath !== undefined && (!guardPath || guardPath.length > 1024)) throw new TypeError('Invalid realtime guard path');
        } catch {
            return Response.json({ code: 'COSSACK_WS_CONTEXT_INVALID', error: 'Invalid WebSocket identity context.' }, { status: 400 });
        }
        const { 0: client, 1: server } = new WebSocketPair();
        const peer: SocketPeerAttachment = {
            user, request: snapshotSocketRequest(request, params), identity, componentPath, scopeKey,
            ...(owner ? { owner } : {}), ...(guardPath ? { guardPath } : {}),
        };
        try {
            // The size limit of an attachment depends on the Workers runtime version.
            server.serializeAttachment(peer);
        } catch {
            return Response.json({ code: 'COSSACK_WS_CONTEXT_TOO_LARGE', error: 'WebSocket peer context exceeds the attachment limit.' }, { status: 413 });
        }

        let joined: Response | undefined;
        const authorized = targetValid && await this.authorizeWebSocketPeer(server, peer, async context => {
            joined = await this.join(server, client, url, { componentPath, page, params, scopeKey, owner, context, user: context.get('user') });
        });
        if (!authorized) {
            // The browser can read a close code only after the upgrade.
            this.state.acceptWebSocket(server);
            closeUnauthorizedSocket(server);
            return new Response(null, { status: 101, webSocket: client });
        }
        return joined!;
    }

    private async join(server: WebSocket, client: WebSocket, url: URL, request: DurableObjectComponentRequest): Promise<Response> {
        const { componentPath, page, params, scopeKey } = request;
        await this.ensureComponentInstance();
        if (this.componentInstance && this.componentInstance.__cossack_rpcOwner !== componentPath) {
            return Response.json({ code: 'COSSACK_WS_SCOPE_MISMATCH', error: 'WebSocket component does not match its Durable Object scope.' }, { status: 403 });
        }

        let accepted = false;
        await this.initializeComponent(async () => {
            if (this.componentInstance && this.componentInstance.__cossack_rpcOwner !== componentPath) return;
            if (this.componentInstance && !this.runtime?.stateful && this.state.getWebSockets().length === 0) {
                const previous = this.componentInstance;
                this.componentInstance = undefined;
                this.runtime = undefined;
                await this.disposeComponent(previous);
            }
            if (!this.componentInstance) await this.startComponent(request, url.search);
            if (!this.componentInstance) return;
            // Accept inside the initialization, or an overlapping join sees no sockets and resets the component.
            this.state.acceptWebSocket(server);
            accepted = true;
        });
        if (!this.componentInstance) return new Response('Failed to initialize component', { status: 500 });
        if (this.componentInstance.__cossack_rpcOwner !== componentPath) {
            return Response.json({ code: 'COSSACK_WS_SCOPE_MISMATCH', error: 'WebSocket component does not match its Durable Object scope.' }, { status: 403 });
        }
        if (!accepted) this.state.acceptWebSocket(server);

        // A stateless page keeps its SSR state. Shared owners send their live state to each new peer.
        const runtime = this.runtime;
        if (runtime && (runtime.stateful || (request.owner !== undefined && request.owner !== 'page'))) {
            const currentState = this.componentInstance.getInitialState();
            await runtime.sendToClient(server, { type: 'state-update', state: currentState.public });
        }

        return new Response(null, { status: 101, webSocket: client });
    }

    abstract getComponentRegistry(componentPath?: string): Promise<Map<string, new () => Cossack>>;

    protected async authorizeWebSocketPeer(
        _client: WebSocket,
        peer: SocketPeerAttachment,
        operation: (context: Context) => Promise<void>,
    ): Promise<boolean> {
        if (!peer.request) return false;
        await operation(socketRequestContext(peer.request, this.env, peer.user));
        return true;
    }

    async handleStateRequest(request: Request): Promise<Response> {
        const url = new URL(request.url);

        await this.ensureComponentInstance();
        const storedStateful = await this.state.storage.get('stateful');
        if (storedStateful !== true) {
            return new Response(JSON.stringify({ public: {} }), {
                headers: { 'Content-Type': 'application/json' }
            });
        }

        if (!this.componentInstance) {
            return new Response(JSON.stringify({ error: 'Component not initialized' }), { status: 404 });
        }

        if (url.pathname === '/state') {
            const currentState = this.componentInstance.getInitialState();
            return new Response(stringifyWire(currentState), {
                headers: { 'Content-Type': 'application/json' }
            });
        }

        return new Response('Not found', { status: 404 });
    }

    async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
        await this.ensureComponentInstance();
        if (!this.componentInstance) {
            try { if (!await this.wakeComponent(ws)) return; }
            catch (error) { logRuntimeFailure({ runtime: 'cloudflare' }, 'initialization', 'COSSACK_RUNTIME_FAILED', error); }
        }
        if (!this.componentInstance || !this.runtime) {
            ws.close(1011, 'Component not available, please reconnect');
            return;
        }

        await this.runtime.onClientMessage(ws, message as string);
    }

    async webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean) {
        // Codes 1004, 1005, 1006 and 1015 are not valid in a close frame.
        const wireCode = (code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code))
            || (code >= 3000 && code <= 4999) ? code : wasClean ? 1000 : 1011;
        try { ws.close(wireCode, code === wireCode ? reason : ''); }
        catch { }
        for (const cancel of rpcCancellations(ws).values()) cancel();
        rpcCancellations(ws).clear();
        this.runtime?.retireClient(ws);
    }
    async webSocketError(ws: WebSocket) {
        await this.webSocketClose(ws, 1011, 'Socket error', false);
    }
}
