import {readFile} from "node:fs/promises";
import {strict as assert} from "node:assert";
import JSZip from "jszip";

const zip = await JSZip.loadAsync(await readFile("package.zip"), {checkCRC32: true});
async function read(name) {
    const file = zip.file(name);
    assert(file, "Missing package entry " + name);
    const bytes = await file.async("nodebuffer");
    assert(bytes.length, "Empty package entry " + name);
    return bytes;
}

const manifest = JSON.parse(await read("plugin.json"));
const project = JSON.parse(await readFile("package.json", "utf8"));
assert.equal(manifest.name, project.name);
assert.equal(manifest.version, project.version);
if (process.env.GITHUB_REF_TYPE === "tag") {
    assert.equal(process.env.GITHUB_REF_NAME, "v" + manifest.version);
}
for (const name of ["index.js", "index.css", "LICENSE", "THIRD-PARTY-NOTICES.txt", ...new Set(Object.values(manifest.readme))]) {
    await read(name);
}
const zh = JSON.parse(await read("i18n/zh_CN.json"));
const en = JSON.parse(await read("i18n/en_US.json"));
assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
for (const [file, limit, width, height] of [["icon.png", 64, 160, 160], ["preview.png", 512, 1024, 768]]) {
    const data = await read(file);
    assert.equal(data.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", file + " must be encoded as PNG");
    assert.equal(data.toString("ascii", 12, 16), "IHDR", file + " is missing the PNG header");
    assert.equal(data.readUInt32BE(16), width, file + " width");
    assert.equal(data.readUInt32BE(20), height, file + " height");
    assert(data.length <= limit * 1024, file + " exceeds " + limit + " KiB");
}
console.log("Validated package.zip", manifest.name, manifest.version);
