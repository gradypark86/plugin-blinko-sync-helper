import {existsSync, readFileSync, readdirSync} from "node:fs";
import {dirname, join, sep} from "node:path";

// Collect notices for the dependency modules actually included in the release.
export function dependencyNotices() {
    return {
        name: "dependency-notices",
        generateBundle(_, bundle) {
            const notices = new Map();
            for (const chunk of Object.values(bundle)) {
                if (chunk.type !== "chunk") continue;
                for (const id of Object.keys(chunk.modules)) {
                    if (!id.includes("node_modules") || id.includes("\0")) continue;
                    let dir = dirname(id);
                    while (dir.includes("node_modules" + sep) || dir.includes("node_modules/")) {
                        const description = join(dir, "package.json");
                        if (existsSync(description)) {
                            const pkg = JSON.parse(readFileSync(description, "utf8"));
                            if (pkg.name && pkg.version) {
                                const name = pkg.name + " " + pkg.version;
                                if (notices.has(name)) break;
                                const file = readdirSync(dir).find(f => /^licen[cs]e(?:\.(md|txt))?$/i.test(f));
                                if (!file) this.error("Missing license text for " + name);
                                notices.set(name, readFileSync(join(dir, file), "utf8").trim());
                                break;
                            }
                        }
                        dir = dirname(dir);
                    }
                }
            }
            const source = [...notices.keys()].sort().map(name => name + "\n\n" + notices.get(name)).join("\n\n\n");
            this.emitFile({type: "asset", fileName: "THIRD-PARTY-NOTICES.txt", source});
        }
    };
}
