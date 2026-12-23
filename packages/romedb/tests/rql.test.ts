import { describe, expect, it } from 'vitest';
import { numberPlaceholders, rqlDatabase, rqlStatement, type RomeDB, type Statement } from '../src/index';

function recording(fail?: (rql: string) => boolean) {
    const sent: string[] = [];
    const answer = async (statements: Statement[]) => {
        const rql = statements[0]!.rql;
        sent.push(rql);
        if (fail?.(rql)) throw new Error(`refused: ${rql}`);
        return { sequence: 1, results: [{ columns: ['n'], rows: [[1n]], affected: 1n }] };
    };
    return { sent, db: { read: answer, write: answer } as unknown as RomeDB };
}

describe('rqlDatabase', () => {
    it('numbers positional placeholders outside quoted text', () => {
        expect(numberPlaceholders("SELECT ? FROM t WHERE a = '?' AND b = ?")).toBe("SELECT $p1 FROM t WHERE a = '?' AND b = $p2");
    });

    it('skips comments', () => {
        expect(numberPlaceholders("SELECT a -- why? don't\nFROM t /* it's ? */ WHERE b = ? AND c = 5 - 3 / ?")).toBe("SELECT a -- why? don't\nFROM t /* it's ? */ WHERE b = $p1 AND c = 5 - 3 / $p2");
        expect(numberPlaceholders('SELECT ? -- end?')).toBe('SELECT $p1 -- end?');
    });

    it('turns a statement with positional placeholders into a batch statement', () => {
        expect(rqlStatement({ sql: "INSERT INTO t (a, b) VALUES (?, ?) ON CONFLICT(a) DO NOTHING", params: ['x', 2] }))
            .toEqual({ rql: 'INSERT INTO t (a, b) VALUES ($p1, $p2) ON CONFLICT(a) DO NOTHING', params: { $p1: 'x', $p2: 2 } });
        expect(rqlStatement({ sql: 'DELETE FROM t', params: [] })).toEqual({ rql: 'DELETE FROM t' });
    });

    it('creates its tables once, before the first statement', async () => {
        const { sent, db } = recording();
        const ledger = rqlDatabase(db, { schema: ['CREATE TABLE IF NOT EXISTS a (k TEXT PRIMARY KEY);\nCREATE INDEX IF NOT EXISTS a_k ON a(k);', 'CREATE TABLE IF NOT EXISTS b (k TEXT)'] });
        await Promise.all([ledger.prepare('SELECT 1').bind().first(), ledger.prepare('UPDATE a SET k = ?').bind('x').run()]);
        await ledger.prepare('SELECT 2').bind().all();
        expect(sent).toEqual([
            'CREATE TABLE IF NOT EXISTS a (k TEXT PRIMARY KEY)', 'CREATE INDEX IF NOT EXISTS a_k ON a(k)', 'CREATE TABLE IF NOT EXISTS b (k TEXT)',
            'SELECT 1', 'UPDATE a SET k = $p1', 'SELECT 2',
        ]);
    });

    it('runs the schema again after it failed', async () => {
        let refuse = true;
        const { sent, db } = recording(rql => refuse && rql.startsWith('CREATE'));
        const ledger = rqlDatabase(db, { schema: 'CREATE TABLE IF NOT EXISTS a (k TEXT)' });
        await expect(ledger.prepare('SELECT 1').bind().first()).rejects.toThrow(/refused/);
        refuse = false;
        await expect(ledger.prepare('SELECT 1').bind().first()).resolves.toEqual({ n: 1 });
        expect(sent).toEqual(['CREATE TABLE IF NOT EXISTS a (k TEXT)', 'CREATE TABLE IF NOT EXISTS a (k TEXT)', 'SELECT 1']);
    });
});
