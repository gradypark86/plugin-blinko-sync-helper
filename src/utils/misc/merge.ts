import deepmerge from "deepmerge";

export function mergeIgnoreArray<T>(...args: Partial<T>[]): T {
    return deepmerge.all<T>(args, {arrayMerge: (_target, source, _options) => source});
}
