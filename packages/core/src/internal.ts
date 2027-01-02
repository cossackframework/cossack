/** The names that Cossack packages share. They can change in any release. */
export { RPC_JSON_RESPONSE_MAX_BYTES, RPC_RESPONSE_LIMIT_HEADER } from './shared/rpc-json';
export { RPC_JSON_RESPONSE_LIMIT_MAX_BYTES, collectServerMethodMetadata, serverMethodResponseLimit, validateRpcByteLimit } from './shared/server-method-metadata';
export * from './shared/cossack';
export * from './shared/register';
export * from './shared/decorators';
export * from './shared/environment';
export type { User, PublicUserProjection } from './shared/user';
export { setPublicUserProjection, toPublicUser } from './shared/user';
export * from './shared/head';
export * from './shared/runtime';
export * from './shared/runtime-capabilities';
export * from './shared/storage-capabilities';
export * from './shared/image';
export * from './shared/ref';
export * from './shared/standard-schema';
export * from './shared/input-schema';
export * from './shared/action-input';
export * from './shared/action-authorization';
export * from './shared/forms';
export { createForm, FormState, type FormField, type FormFieldKind, type FormFieldOptions, type FormFieldPath, type FormFieldValue, type FormInputAttributes, type FormAttributes, type FormOptions, type FormSubmitResult } from './shared/form';
export * from './shared/crypto';
export * from './shared/missing-table';
export * from './shared/flash';
export * from './shared/server-resource';
export * from './shared/task';
export { optimistic, OptimisticEditError, type OptimisticEdits } from './shared/optimistic';
export * from './shared/request-context';
export { CLIENT_BUILD_HEADER as __CLIENT_BUILD_HEADER, __isClientOutdated, __reportClientBuild } from './shared/client-build';
export { componentKind } from './shared/component-kind';
export { describeProps, readRpcTargetSteps as __readRpcTargetSteps, resolveRpcChild as __resolveRpcChild } from './shared/child-target';
export { lockedStateKeys as __lockedStateKeys, openSealedState as __openSealedState, sealState as __sealState, SEALED_STATE_KEY as __SEALED_STATE_KEY, type SealContext as __SealContext } from './shared/locked-state';
export { createStateChanges as __createStateChanges, snapshotStateRecord as __snapshotStateRecord } from './shared/rpc-stream';
export { WIRE_UNDEFINED as __WIRE_UNDEFINED, parseWire as __parseWire, restoreWire as __restoreWire, stringifyWire as __stringifyWire } from './shared/wire';
export { ServerRenderPass as __ServerRenderPass } from './shared/server-render-pass';
export { setActionIdentityScope, type ActionIdentity, type ActionIdentityScope } from './shared/action-identity-scope';
export { cookie } from './shared/cookie';
export type { CookieOptions } from './shared/cookie';
export { createCossackContext } from './shared/context';
export type { CossackContext, GetFormDataOptions } from './shared/context';
export * from './shared/runtimes/durable-object';
export * from './shared/runtimes/sse';
export * from './shared/container';
export * from './shared/service-bootstrap';
export * from './shared/service-scope';
export * from './shared/cossack-service';
export * from './shared/middleware';
export { isEndpoint, markEndpoint } from './shared/endpoint';
export { refuseRemovedMethods } from './shared/removed-methods';
export { isRpcCallableAction, proxyHttpMethods, sanitizeClientState } from './shared/method-proxy';
export { measureCallState, recordStateWrites, replyState, unsentStateKeys, type StateWriteRecord } from './shared/call-state';
export { isOriginAllowed } from './shared/origin-security';
export * from './shared/rate-limit';
export * from './shared/i18n';
export { ActionValidationError, ClientVisibleError, fieldErrorsOf, isActionValidationError, isClientVisibleError, type FieldErrors } from './shared/errors';
export * from './shared/rpc-stream';
export { RPC_UPLOAD_STREAM_CONTENT_TYPE, UPLOAD_STREAM_BRAND, isUploadStream, serverMethodUploadLimit, uploadTooLarge, type ServerUploadOptions, type UploadStream } from './shared/upload-stream';

export * from './client/navigation';
export * from './shared/url-state';

export { CossackDurableObject, type DurableObjectComponentRequest } from './shared/CossackDurableObject';
export type { RealtimeOwnerKind, SocketPeerAttachment, SocketRequestSnapshot } from './shared/socket-context';
export { isRealtimeComponent, realtimeComponentId, REALTIME_COMPONENT_ID_PROPERTY } from './shared/realtime-owner';
export {
    focusTrap,
    focusFirst,
    focusLast,
    focusNext,
    getTabbable,
} from './shared/focus-trap';
export {
    createStore,
    connectStore,
    type ReactiveStore,
} from './shared/reactive-store';
export {
    html,
    svg,
    nothing,
    TemplateResult,
    css,
    unsafeCSS,
    CSSResult,
} from '@cossackframework/renderer';
export type {
    SVGTemplateResult,
    CSSResultGroup,
} from '@cossackframework/renderer';

export { createRouteBuilder, routeParameters, RouteUrlError, type RouteBuilder, type RouteParameters, type RouteParameter } from './shared/routes';
export { uuidv7 } from './shared/uuid';

export type { CossackRuntimeAdapter, RuntimeWebSocketUpgrade } from './shared/runtime-adapter';
export { startHydration, finishHydration } from './shared/hydration-schedule';
