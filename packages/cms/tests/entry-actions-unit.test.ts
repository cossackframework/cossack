import { afterAll, expect, it, vi } from 'vitest';

vi.mock('virtual:cossack-plugins', () => ({ default: [] }));
vi.stubGlobal('window', { document: {} });
afterAll(() => vi.unstubAllGlobals());

// Only the application's own tsconfig can check the page, so TypeScript must not follow this import.
const file = '../app/src/pages/dashboard/(cms)/content/[collection]/index.ts';
const { default: EntriesPage } = await import(/* @vite-ignore */ new URL(file, import.meta.url).href);

const archive = { label: 'Archive', command: { plugin: 'desk', name: 'archive' } };
const close = { label: 'Close', command: { plugin: 'desk', name: 'close' }, confirm: 'Close this ticket?' };
const row = { id: 'p1', actions: [{ id: 'edit', label: 'Edit', href: '/edit' }, { id: 'trash', label: 'Trash' }, archive, close] };

it('sends the place of an action among the commands, with and without a confirmation', async () => {
    const page = new EntriesPage() as any;
    const runAction = vi.fn(async () => undefined);
    Object.defineProperty(page, 'runAction', { value: runAction });

    await page.pickAction(row, archive);
    expect(runAction.mock.calls).toEqual([['p1', 0]]);

    await page.pickAction(row, close);
    expect(runAction).toHaveBeenCalledTimes(1);
    await page.confirmAction();
    expect(runAction).toHaveBeenLastCalledWith('p1', 1);
    expect(page.pendingAction).toBeNull();
});
