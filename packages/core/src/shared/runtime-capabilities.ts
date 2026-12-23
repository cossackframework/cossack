export type RuntimeName = 'cloudflare' | 'node' | 'unknown';

export type CapabilityStatus = 'available' | 'missing-binding' | 'adapter-required' | 'unsupported';

export interface CapabilityRequirement {
    transports?: readonly ('http' | 'sse' | 'durable-object')[];
    realtimeCoordination?: boolean;
    processLocalRealtime?: boolean;
    durableState?: boolean;
    scheduledHandlers?: boolean;
    /** Object storage bindings, such as R2. */
    serverlessStorage?: boolean;
    cloudflareBindings?: readonly string[];
    filesystem?: boolean;
}

interface RuntimeProfile extends Omit<RequirementSet, 'cloudflareBindings'> {
    cloudflareBindings: boolean;
    adapterRequirements?: readonly (keyof RequirementSet)[];
    bindingRequirements: Partial<Record<keyof RequirementSet, readonly string[]>>;
}

type RequirementSet = Required<Pick<CapabilityRequirement,
    'transports' | 'realtimeCoordination' | 'processLocalRealtime' | 'scheduledHandlers'
    | 'serverlessStorage' | 'filesystem' | 'durableState' | 'cloudflareBindings'>>;

const PROFILES: Record<Exclude<RuntimeName, 'unknown'>, RuntimeProfile> = {
    cloudflare: {
        cloudflareBindings: true,
        transports: ['http', 'sse', 'durable-object'],
        realtimeCoordination: true,
        processLocalRealtime: false,
        durableState: true,
        scheduledHandlers: true,
        serverlessStorage: true,
        filesystem: false,
        bindingRequirements: {
            realtimeCoordination: ['COSSACK_SSE'],
            durableState: ['COSSACK_OBJECT'],
            serverlessStorage: [],
        },
    },
    node: {
        cloudflareBindings: false,
        adapterRequirements: ['scheduledHandlers'],
        transports: ['http', 'sse', 'durable-object'],
        realtimeCoordination: false,
        processLocalRealtime: true,
        durableState: false,
        scheduledHandlers: true,
        serverlessStorage: false,
        filesystem: true,
        bindingRequirements: {},
    },
};

export interface CapabilityResult {
    capability: keyof RequirementSet;
    status: CapabilityStatus;
    missingBindings: string[];
}

export interface CapabilityUse {
    feature: string;
    source: { file: string; line?: number; column?: number };
    requires: CapabilityRequirement;
}

export interface CapabilityDiagnostic {
    code: 'COSSACK_CAPABILITY_UNSUPPORTED' | 'COSSACK_CAPABILITY_BINDING_MISSING' | 'COSSACK_CAPABILITY_ADAPTER_REQUIRED';
    feature: string;
    source: CapabilityUse['source'];
    capability: keyof CapabilityRequirement;
    message: string;
    missingBindings: string[];
}

export function checkCapabilityRequirements(
    runtime: RuntimeName,
    uses: readonly CapabilityUse[],
    bindingNames: readonly string[] = [],
): CapabilityDiagnostic[] {
    const env = Object.fromEntries(bindingNames.map(name => [name, true]));
    return uses.flatMap(use => Object.entries(use.requires).flatMap(([key, requirement]) => {
        if (requirement === false || requirement === undefined) return [];
        const capability = key as keyof CapabilityRequirement;
        const result = evaluateCapability(runtime, capability, env, requirement);
        if (result.status === 'available') return [];
        return [{
            code: result.status === 'unsupported' ? 'COSSACK_CAPABILITY_UNSUPPORTED' as const
                : result.status === 'adapter-required' ? 'COSSACK_CAPABILITY_ADAPTER_REQUIRED' as const
                : 'COSSACK_CAPABILITY_BINDING_MISSING' as const,
            feature: use.feature,
            source: use.source,
            capability,
            missingBindings: result.missingBindings,
            message: `${use.feature} requires ${capability} on ${runtime}: ${formatCapabilityResult(result)}.`,
        }];
    }));
}

function profileFor(runtime: RuntimeName): RuntimeProfile | undefined {
    return runtime === 'unknown' ? undefined : PROFILES[runtime];
}

export function evaluateCapability(
    runtime: RuntimeName,
    capability: keyof RequirementSet,
    env: Record<string, unknown> | undefined,
    requirement?: unknown,
): CapabilityResult {
    const profile = profileFor(runtime);
    if (!profile) {
        return { capability, status: 'unsupported', missingBindings: [] };
    }
    if (capability === 'transports') {
        const requested = Array.isArray(requirement) ? requirement : profile.transports;
        const results = requested.map(transport => evaluateTransportCapability(runtime, transport, env));
        if (results.some(result => result.status === 'unsupported')) return { capability, status: 'unsupported', missingBindings: [] };
        const missingBindings = [...new Set(results.flatMap(result => result.missingBindings))];
        return { capability, status: missingBindings.length ? 'missing-binding' : 'available', missingBindings };
    }
    const supported = profile[capability] === true;
    if (!supported) return { capability, status: 'unsupported', missingBindings: [] };
    if (requirement === false) return { capability, status: 'unsupported', missingBindings: [] };
    if (profile.adapterRequirements?.includes(capability)) return { capability, status: 'adapter-required', missingBindings: [] };
    const required: readonly string[] = capability === 'cloudflareBindings' && Array.isArray(requirement)
        ? [...new Set(requirement)] : profile.bindingRequirements[capability] ?? [];
    const present = env ?? {};
    const missingBindings = required.filter(name => present[name] === undefined || present[name] === null);
    return missingBindings.length
        ? { capability, status: 'missing-binding', missingBindings }
        : { capability, status: 'available', missingBindings: [] };
}

export function supportsTransport(runtime: RuntimeName, transport: string): boolean {
    const profile = profileFor(runtime);
    return profile ? profile.transports.some(candidate => candidate === transport) : false;
}

export function evaluateTransportCapability(
    runtime: RuntimeName,
    transport: string,
    env: Record<string, unknown> | undefined,
): CapabilityResult {
    const capability = 'transports';
    if (!supportsTransport(runtime, transport)) return { capability, status: 'unsupported', missingBindings: [] };
    const binding = runtime === 'cloudflare'
        ? transport === 'sse' ? 'COSSACK_SSE' : transport === 'durable-object' ? 'COSSACK_OBJECT' : undefined
        : undefined;
    const missingBindings = binding && (env?.[binding] === undefined || env?.[binding] === null) ? [binding] : [];
    return { capability, status: missingBindings.length ? 'missing-binding' : 'available', missingBindings };
}

export function describeRuntimeCapabilities(
    runtime: RuntimeName,
    env: Record<string, unknown> | undefined,
): Record<keyof RequirementSet, CapabilityResult> {
    const profile = profileFor(runtime);
    const capabilities: Array<keyof RequirementSet> = [
        'transports', 'realtimeCoordination', 'processLocalRealtime',
        'scheduledHandlers', 'serverlessStorage', 'filesystem', 'durableState', 'cloudflareBindings',
    ];
    const results = {} as Record<keyof RequirementSet, CapabilityResult>;
    for (const capability of capabilities) {
        results[capability] = profile
            ? evaluateCapability(runtime, capability, env)
            : { capability, status: 'unsupported', missingBindings: [] };
    }
    return results;
}

export function formatCapabilityResult(result: CapabilityResult): string {
    if (result.status === 'available') return `${result.capability}: available`;
    if (result.status === 'adapter-required') return `${result.capability}: requires an adapter integration; not provided by the built-in runtime adapter`;
    if (result.status === 'missing-binding') {
        return `${result.capability}: missing binding(s) ${result.missingBindings.join(', ')}`;
    }
    return `${result.capability}: unsupported on this runtime`;
}
