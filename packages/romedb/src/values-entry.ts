// Browser code can import this file, so keep Node APIs and the client out.
export { Float64, Record as RecordId, Vector, type Value } from '@romedb/client/values';
export { toTransport, fromTransport, TRANSPORT_VERSION, type TransportValue } from './transport';
