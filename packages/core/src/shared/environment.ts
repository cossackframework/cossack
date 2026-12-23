// The library build replaces this module with a constant for browsers.
export const isServer = typeof window === 'undefined' || typeof window.document === 'undefined';
