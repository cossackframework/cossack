export interface AiRequest {
    readonly system?: string;
    readonly prompt: string;
    /** In the provider's tokens. `AI_LIMITS.maxTokens` caps it. */
    readonly maxTokens?: number;
    readonly signal?: AbortSignal;
}

export interface AiProvider {
    readonly name: string;
    complete(request: AiRequest): Promise<string>;
}

export const AI_LIMITS = Object.freeze({ prompt: 60_000, system: 8_000, maxTokens: 4_000 });

export function checkAiRequest(request: AiRequest): AiRequest {
    if (typeof request?.prompt !== 'string' || !request.prompt.trim()) throw new Error('The prompt is empty.');
    if (request.prompt.length > AI_LIMITS.prompt) throw new Error(`The prompt is longer than ${AI_LIMITS.prompt} characters.`);
    if (request.system !== undefined && (typeof request.system !== 'string' || request.system.length > AI_LIMITS.system)) throw new Error(`The system text is longer than ${AI_LIMITS.system} characters.`);
    const maxTokens = request.maxTokens === undefined ? 1_000 : Math.min(Math.max(Math.trunc(request.maxTokens), 1), AI_LIMITS.maxTokens);
    return { ...request, maxTokens };
}
