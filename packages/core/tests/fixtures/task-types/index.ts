import { Cossack, Task, ClientTask, ServerTask, type TaskContext } from '@cossackframework/core';
import { type TaskDependency } from '@cossackframework/core/internal';
class Parent extends Cossack { inherited = 1; }
class Search extends Parent {
    query = '';
    nullable: null = null;
    absent: undefined = undefined;
    result: string[] = [];
    form: { user: { name: string } | null; rows: { id: number }[] } = { user: null, rows: [] };
    readonly fixed = 1;
    get calculated() { return 1; }
    @Task<Search>({ track: ['query', 'form', 'inherited', 'nullable', 'absent'] as const })
    async search(_signal: AbortSignal, task: TaskContext<Search>) {
        task.commit({ result: ['valid'], query: 'next', inherited: 2, nullable: null, absent: undefined });
        // @ts-expect-error wrong result type
        task.commit({ result: [2] });
        // @ts-expect-error missing field
        task.commit({ missing: 1 });
        // @ts-expect-error readonly field
        task.commit({ fixed: 2 });
        // @ts-expect-error computed getter
        task.commit({ calculated: 2 });
        // @ts-expect-error method is not a field
        task.commit({ search: async () => {} });
        // @ts-expect-error only synchronous field patches
        task.commit(() => { this.result = []; });
        // @ts-expect-error promise is not a patch
        task.commit(Promise.resolve({ result: [] }));
        // @ts-expect-error immutable context
        task.signal = new AbortController().signal;
    }
    @ClientTask<Search>({ track: ['form'] }) client() {}
    @ServerTask<Search>({ track: ['inherited'] }) server() {}
}
Task<Search>({ track: ['query'] });
// @ts-expect-error unknown dependency
Task<Search>({ track: ['typo'] });
// @ts-expect-error a path is not a field
ClientTask<Search>({ track: ['form.user'] });
// @ts-expect-error function dependency
Task<Search>({ track: ['search'] });
const privateShape: readonly TaskDependency<{ hidden: string }>[] = ['hidden'];
Task<{ hidden: string }>({ track: privateShape });
Task({ track: ['anything'] });
