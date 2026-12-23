import '../src/config';
declare module '../src/config' {
    interface CossackConfigRegistry {
        database: { driver: string; connections: { mysql: { host: string; port: number } } };
        realtime: { marker: string; port: number };
        sample: { name: string };
    }
}
