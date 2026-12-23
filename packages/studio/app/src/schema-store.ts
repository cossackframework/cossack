import { createStore } from '@cossackframework/core';
import type { StudioSchema } from '../../src/lib/schema-types';

export const studioSchemaCatalog = createStore<StudioSchema | null>(null);
