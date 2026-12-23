import { developmentName, developmentValueReader, type DevelopmentStateSnapshot } from './development-inspection';

export class StateContainer {
    private _publicState = new Map<string, unknown>();
    private _internalState = new Map<string, unknown>();
    private _initializedKeys = new Set<string>();

    developmentSnapshot(selected: ReadonlySet<string>, clientKeys: ReadonlySet<string>): DevelopmentStateSnapshot {
        if (!import.meta.env?.DEV) return { fields: [], truncated: false };
        const fields: DevelopmentStateSnapshot['fields'] = [], seen = new Set<string>();
        const read = developmentValueReader();
        let truncated = false;
        const append = (name: string, value: unknown, visibility: 'public' | 'client') => {
            if (seen.has(name)) return;
            if (fields.length >= 64) { truncated = true; return; }
            seen.add(name); fields.push({ name: developmentName(name), visibility,
                value: selected.has(name) ? read(value, name) : { type: 'omitted' } });
        };
        for (const name of selected) {
            if (this._publicState.has(name)) append(name, this._publicState.get(name), 'public');
            else if (clientKeys.has(name) && this._internalState.has(name)) append(name, this._internalState.get(name), 'client');
        }
        for (const [name, value] of this._publicState) { append(name, value, 'public'); if (truncated) break; }
        for (const name of clientKeys) { if (truncated) break; if (this._internalState.has(name)) append(name, this._internalState.get(name), 'client'); }
        return { fields, truncated };
    }

    getPublicState(): Record<string, unknown> {
        return Object.fromEntries(this._publicState);
    }

    getInternalState(): Record<string, unknown> {
        return Object.fromEntries(this._internalState);
    }

    getPublic(key: string): unknown {
        return this._publicState.get(key);
    }

    getInternal(key: string): unknown {
        return this._internalState.get(key);
    }

    setPublic(key: string, value: unknown): void {
        this._publicState.set(key, value);
        this._initializedKeys.add(key);
    }

    setInternal(key: string, value: unknown): void {
        this._internalState.set(key, value);
        this._initializedKeys.add(key);
    }

    isInitialized(key: string): boolean {
        return this._initializedKeys.has(key);
    }

    hasPublicState(): boolean {
        return this._publicState.size > 0;
    }

    hasInternalState(): boolean {
        return this._internalState.size > 0;
    }
}
