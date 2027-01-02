type IsTaskFunction<Value> = [NonNullable<Value>] extends [never] ? false :
    NonNullable<Value> extends Function ? true : false;

/** The name of a field, not of a method. */
export type TaskDependency<Host> = 0 extends (1 & Host) ? string | symbol : {
    [Key in keyof Host]-?: IsTaskFunction<Host[Key]> extends true ? never : Key;
}[keyof Host];

type Equal<Left, Right, Yes, No> =
    (<T>() => T extends Left ? 1 : 2) extends (<T>() => T extends Right ? 1 : 2) ? Yes : No;
type WritableTaskKeys<Values> = {
    [Key in keyof Values]-?: IsTaskFunction<Values[Key]> extends true ? never :
        Equal<{ [Field in Key]: Values[Field] }, { -readonly [Field in Key]: Values[Field] }, Key, never>;
}[keyof Values] & string;

export type TaskCommit<Values extends object> = Partial<Pick<Values, WritableTaskKeys<Values>>>;

export interface TaskContext<Values extends object = Record<string, unknown>> {
    readonly signal: AbortSignal;
    readonly task: string | symbol;
    readonly component: string;
    readonly trigger: string;
    readonly isCurrent: boolean;
    /** Set reactive fields. Returns false when this run is out of date. */
    commit(values: TaskCommit<Values>): boolean;
}

export class TaskCommitError extends Error {
    constructor(detail: string) {
        super(`[Cossack] Invalid task commit: ${detail}`);
        this.name = 'TaskCommitError';
    }
}
