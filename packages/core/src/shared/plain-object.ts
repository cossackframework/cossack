/** Methods of Date, Map, Set and class instances throw on a Proxy. */
export function isPlainObjectOrArray(value: object): boolean {
    return Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype;
}
