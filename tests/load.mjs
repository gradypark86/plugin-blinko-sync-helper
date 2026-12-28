import fs from "node:fs";
import {createRequire} from "node:module";
import path from "node:path";
import {fileURLToPath} from "node:url";
import ts from "typescript";

const require = createRequire(import.meta.url);
const src = fileURLToPath(new URL("../src/", import.meta.url));
const compiled = new Map();

// A fresh module graph per test keeps plugin globals isolated. Only the host and
// network boundaries are substituted. The production Svelte UI is checked separately.
export function loadPlugin({fetchSyncPost, fetch, Plugin, showMessage, config, confirm} = {}) {
    const cache = new Map();
    const sdk = {
        fetchSyncPost, showMessage, confirm, getFrontend: () => "desktop",
        Plugin: Plugin ?? class {
            addIcons() {}
            addTopBar({callback}) {
                this.click = callback;
                return {innerHTML: ""};
            }
            async loadData() { return config; }
            async saveData(name, value) { this.saved = value; }
        }
    };

    function importModule(name, parent = src) {
        if (name === "siyuan") return sdk;
        if (name.endsWith(".scss") || name.endsWith(".svelte")) return {};
        if (!name.startsWith("@/") && !name.startsWith(".")) return require(name);
        const file = name.startsWith("@/") ? path.join(src, name.slice(2)) : path.resolve(parent, name);
        const filename = fs.existsSync(file + ".ts") ? file + ".ts" : path.join(file, "index.ts");
        if (cache.has(filename)) return cache.get(filename);
        if (!compiled.has(filename)) {
            const {outputText} = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
                compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true},
                fileName: filename
            });
            compiled.set(filename, new Function("exports", "require", "fetch", outputText));
        }
        const exports = {};
        cache.set(filename, exports);
        const localRequire = specifier => importModule(specifier, path.dirname(filename));
        compiled.get(filename)(exports, localRequire, fetch);
        return exports;
    }
    return {importModule};
}
