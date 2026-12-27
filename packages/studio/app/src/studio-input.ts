import { input, type InputSchema } from '@cossackframework/core/input';
import type {
  BrowseFilterOperator,
  BrowseSort,
  InsertCell,
  InsertValueKind,
} from '../../src/lib/query-types';

type CellValue = { mode: 'null' } | { mode: 'value'; value: string; valueKind?: InsertValueKind };
type RowKey = Record<string, unknown>;

const VALUE_KINDS = [
  'text', 'number', 'boolean', 'json', 'date', 'datetime', 'timestamp', 'uuid-v4', 'uuid-v7', 'blob',
] as const satisfies readonly InsertValueKind[];
const OPERATORS = [
  'eq', 'ne', 'contains', 'starts-with', 'ends-with', 'gt', 'gte', 'lt', 'lte', 'is-null', 'is-not-null',
] as const satisfies readonly BrowseFilterOperator[];
const DIRECTIONS = ['asc', 'desc'] as const satisfies readonly BrowseSort['direction'][];
const VALUE_TAGS = ['bigint', 'date', 'blob', 'number', 'unsupported'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function isKeyValue(value: unknown): boolean {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true;
  return isRecord(value) && VALUE_TAGS.includes(value.$type as string) && typeof value.value === 'string';
}

function isInsertCell(cell: unknown): boolean {
  if (!isRecord(cell)) return false;
  if (cell.mode === 'omit' || cell.mode === 'null') return true;
  return cell.mode === 'value' && typeof cell.value === 'string' &&
    (cell.valueKind === undefined || VALUE_KINDS.includes(cell.valueKind as InsertValueKind));
}

// The request limit of 1 MB bounds text. SQLite and views have no short limit for names.
export const text = input.string();
export const number = input.number();
export const filters = input.array(input.object({
  column: text,
  operator: input.enum(OPERATORS),
  value: text.optional(),
}), { maxItems: 100 }).optional();
export const sort = input.array(input.object({
  column: text,
  direction: input.enum(DIRECTIONS),
}), { maxItems: 100 }).optional();
export const rowKey = input.record<RowKey>()
  .refine((key) => Object.values(key).every(isKeyValue), 'Expected the key of a row.');
export const rowKeys = input.array(rowKey, { maxItems: 1000 });
export const rowValues = input.record();
export const cellValue = input.object({
  mode: input.enum(['null', 'value']),
  value: text.optional(),
  valueKind: input.enum(VALUE_KINDS).optional(),
}).refine((cell) => cell.mode === 'null' || cell.value !== undefined, 'Expected a value.') as InputSchema<CellValue>;
export const insertCells = input.record<Record<string, InsertCell>>()
  .refine((cells) => Object.values(cells).every(isInsertCell), 'Expected a value for each column.');
