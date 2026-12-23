import { defineAction } from '@cossackframework/core/hooks';
import type { Statement } from '@cossackframework/romedb';

export interface PathsMovedEvent {
    readonly eventId: string;
    readonly topic: 'paths.moved';
    readonly at: number;
    readonly kind: 'collection' | 'taxonomy';
    readonly name: string;
    readonly from: string;
    readonly to: string;
    readonly by: string | null;
}

export const pathsMoved = defineAction<PathsMovedEvent>('cms.paths.moved', { version: 1, timeoutMs: 60_000 });

export function pathsMovedStatement(move: Omit<PathsMovedEvent, 'eventId' | 'topic'>): Statement {
    const event: PathsMovedEvent = { ...move, eventId: `paths.moved:${move.kind}:${move.name}:${crypto.randomUUID()}`, topic: 'paths.moved' };
    return {
        rql: 'INSERT INTO cms_outbox (id, topic, payload, created_at, available_at, attempts, lease_until) VALUES ($move_id, $move_topic, $move_payload, $move_at, $move_at, 0, 0)',
        params: { $move_id: event.eventId, $move_topic: event.topic, $move_payload: JSON.stringify(event), $move_at: event.at },
    };
}
