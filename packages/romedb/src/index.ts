// `RecordId` is RomeDB's `Record`, renamed so it does not hide TypeScript's `Record`.
export {
    connect,
    normalizeUrl,
    validatePrepared,
    ClientError,
    RemoteDatabase,
    Float64,
    Record as RecordId,
    Vector,
    encodeValue,
    decodeValue,
    type RequestOptions,
    type ReadOptions,
    type WriteOptions,
    type WorkLimits,
    type PreparedWrite,
    type QueryResult,
    type BatchResult,
    type Capabilities,
    type DatabaseFile,
    type DatabaseInfo,
    type FileExportOptions,
    type ConnectOptions,
    type WarmResult,
    type Outcome,
    type ClientLimit,
    type Value,
    type PortableValue,
} from '@romedb/client';

export { toTransport, fromTransport, TRANSPORT_VERSION, type TransportValue } from './transport';
export { objects, first, one, scalar, affected, DuplicateColumnError, CardinalityError, type Row } from './rows';

export {
    RomeDB,
    createRomeDB,
    compareVersions,
    REQUIRED_ENGINE_VERSION,
    EngineVersionError,
    UncertainWriteError,
    RequestTooLargeError,
    isClientFull,
    MAX_STATEMENTS,
    LOCAL_REQUEST_BYTES,
    CLOUD_REQUEST_BYTES,
    RESULT_BYTES,
    MAX_ROWS,
    statementBytes,
    type DatabaseClient,
    type Statement,
    type RomeDBOptions,
    type RomeDBWorkLimits,
    type RomeDBRetryOptions,
    type ReadCallOptions,
    type WriteCallOptions,
    type Reconciler,
    type RecoveryReport,
} from './database';
export {
    MemoryPendingWriteStore,
    PendingWriteConflictError,
    encodePendingWrite,
    decodePendingWrite,
    preparedRequestId,
    pendingCursor,
    pagePendingWrites,
    type PendingWrite,
    type PendingWriteStore,
    type PendingListOptions,
    type PendingCursor,
} from './pending';

export { organizationDatabases, type DatabaseDirectory } from './directory';

export { rqlDatabase, rqlStatement, numberPlaceholders, type RqlDatabase, type RqlStatement, type RqlBound, type RqlDatabaseOptions } from './rql';
