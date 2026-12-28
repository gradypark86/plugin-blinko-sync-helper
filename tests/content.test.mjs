import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {loadPlugin} from "./load.mjs";

const note = {
    id: 1,
    createdAt: "2026-10-01T01:02:03.000Z",
    updatedAt: "2026-10-02T02:03:04.000Z"
};

function setup(mocks = {}, advanced = {}) {
    const {importModule} = loadPlugin(mocks);
    const {DataHandleBlinko, resolveRelations} = importModule("@/controllers/plugin/blinko/data-handle");
    const {DEFAULT_CONFIG} = importModule("@/constants/config/default");
    const config = structuredClone(DEFAULT_CONFIG);
    config.base.host = "https://example.test/blinko";
    config.base.token = "synthetic";
    Object.assign(config.advanced, advanced);
    const handler = new DataHandleBlinko(config, "source");
    return {handler, resolveRelations, importModule, config};
}

test("tags and bare links coexist without rewriting fenced code, escapes, or existing Markdown", async () => {
    const {handler, importModule} = setup({}, {isSuperLabel: true, labelName: "group", isHandleHref: true});
    const {getInlineTags} = importModule("@/controllers/plugin/blinko/markdown");
    const protectedText = [
        "[label #tag](https://other.test/x#part) \x60#inline\x60 \\#escaped",
        "",
        "\x60\x60\x60sh",
        "#comment",
        "\x60\x60\x60"
    ].join("\n");
    const content = "#work #done# https://other.test/x#part\n" + protectedText;
    assert.deepEqual([...getInlineTags(content)], ["work", "done"]);
    const expected = "#group/work# #group/done# [https://other.test/x#part](https://other.test/x#part)\n" + protectedText;
    assert.equal((await handler.convert({...note, content})).body, expected);
    assert.equal((await handler.convert({...note, content})).body, expected);
    assert.equal((await handler.convert({...note, content: "\uFEFF" + content})).body, "\uFEFF" + expected);
});

test("escape SiYuan attributes and superblock delimiters once, keeping examples in code literal", () => {
    const {escapeStructuralMarkers} = setup().importModule("@/controllers/plugin/blinko/markdown");
    const examples = [
        "~~~md", "{{{row", "}}}", "{: id=\"example\"}", "~~~", "",
        "    {{{col", "    }}}", "",
        "- \x60\x60\x60", "  }}}", "  \x60\x60\x60", "",
        "inline \x60text", "{: example}", "end\x60", "",
        "text {{{row", '{{select * from blocks where id="abc"}}'
    ].join("\n");
    const raw = "\uFEFF{{{row\n\n  }}}\n- {: a}\n> 1. {: b}\n\n" + examples;
    const safe = "\uFEFF\\{{{row\n\n  \\}}}\n- \\{: a}\n> 1. \\{: b}\n\n" + examples;
    assert.equal(escapeStructuralMarkers(raw), safe);
    assert.equal(escapeStructuralMarkers(safe), safe);
});

test("snapshot normalization only ignores volatile fields in SiYuan block attributes", () => {
    const {normalizeSnapshot} = setup().importModule("@/controllers/plugin/blinko/markdown");
    const fields = ' updated="20261228012309" custom-blinko-root="doc-1" custom-blinko-title="aa" custom-blinko-snapshot="bb"';
    const sample = '{: id="sample"' + fields + '}';
    const literal = [
        "Title" + fields,
        "~~~md", sample, "~~~", "",
        "    " + sample, "",
        "\x60inline", sample, "end\x60", "",
        "text " + sample,
        '{: name="example" updated="20261228012309"}'
    ].join("\n");
    const attrs = '{: id="block-1" name="value with }" custom-blinko-id="42"';
    const input = "- " + attrs + fields + "}Title\n\n" + literal + '\n{: custom-blinko-id="42"' + fields + '}';
    const expected = "- " + attrs + "}Title\n\n" + literal + '\n{: custom-blinko-id="42"}';
    assert.equal(normalizeSnapshot(input), expected);
    assert.notEqual(normalizeSnapshot(input.replace("Title" + fields, "Title updated=\"123\"")), expected);
});

test("a trailing unclosed fence ends before tags, native references and SiYuan attributes", async () => {
    const {handler, resolveRelations} = setup();
    const content = "~~~~js\n#literal [[notes/3]]\n~~~";
    const item = await handler.convert({
        ...note, content, references: [{toNoteId: 2}], tags: [{tag: {name: "appended"}}]
    });
    assert.equal(resolveRelations(item, new Map([["2", "block"]])),
        content + '\n~~~~\n\n#appended#\n\n((block "Blinko 2"))');
    for (const complete of ["~~~js\nexample\n  ~~~~\n", "    ~~~\n    sample", "\x60\x60\x60js\n\x60\x60\x60"]) {
        assert.equal((await handler.convert({...note, content: complete})).body, complete);
    }
    const code = "\x60\x60\x60js\nexample\n";
    assert.equal((await handler.convert({...note, content: code})).body, code + "\x60\x60\x60");
});

test("forward references, embeds and same-host links resolve deterministically while missing targets stay readable", async () => {
    const {handler, resolveRelations} = setup({}, {formatDataTime: "HH:mm"});
    const content = "[[notes/2]] [Target](/detail?id=3)\n\n![[4]]\n\n\x60[[notes/2]]\x60 [[notes/5]]";
    const item = await handler.convert({
        ...note, content,
        references: [{toNoteId: 2}, {toNoteId: 4}, {toNoteId: 6}],
        referencedBy: [{fromNoteId: 7}]
    });
    assert.equal(item.updatedAt, note.updatedAt);
    assert.equal(item.body, content + "\n\n[[notes/6]]");
    assert.deepEqual(item.references, ["2", "3", "5", "4", "6"]);
    assert.deepEqual(item.embeds, ["4"]);
    const ids = new Map([["2", "doc2"], ["3", "doc3"], ["4", "doc4"], ["6", "doc6"]]);
    const expected = '((doc2 "Blinko 2")) ((doc3 "Target"))\n\n{{select * from blocks where id="doc4"}}\n\n\x60[[notes/2]]\x60 [[notes/5]]\n\n((doc6 "Blinko 6"))';
    assert.equal(resolveRelations(item, ids), expected);
    assert.equal(resolveRelations(item, ids), expected);
    assert.equal(resolveRelations(item, new Map()), item.body);
});

test("backlinks look up a document once and preserve existing SiYuan references", async () => {
    let queries = 0;
    const {handler} = setup({
        async fetchSyncPost(url, data) {
            if (url.endsWith("/getNotebookConf")) return {code: 0, data: {conf: {}}};
            assert.equal(url, "/api/query/sql");
            assert.match(data.stmt, /Today''s notes/);
            queries++;
            return {code: 0, data: [{id: "20261002112233-abcdefg"}]};
        }
    }, {isHandleBacklinks: true});
    const original = "((Today's notes))";
    const linked = '((20261002112233-abcdefg "Today\'s notes"))';
    assert.equal((await handler.convert({...note, content: original + " " + linked})).body, linked + " " + linked);
    assert.equal((await handler.convert({...note, content: original})).body, linked);
    assert.equal(queries, 1);
});

const png = readFileSync(new URL("../icon.png", import.meta.url));
const photo = {id: 42, name: "sample.png", type: "image/png", size: png.length, path: "/api/file/a.png"};
const withPhoto = {...note, content: '![pic](https://example.test/blinko/api/file/a.png?thumbnail=true "caption")', attachments: [photo]};

test("localize an inline attachment once and reuse the file after a retry", async () => {
    const writes = [];
    const mock = {
        fetch: async url => {
            assert.equal(String(url), "https://example.test/blinko/api/file/a.png");
            return new Response(png, {headers: {"content-type": "image/png"}});
        },
        fetchSyncPost: async (url, data) => {
            if (url.endsWith("/readDir")) {
                return {code: 0, data: writes.map(path => ({name: path.split("/").pop()}))};
            }
            assert.equal(url, "/api/file/putFile");
            assert.deepEqual(Buffer.from(await data.get("file").arrayBuffer()), png);
            writes.push(data.get("path"));
            return {code: 0, data: null};
        }
    };
    const first = await setup(mock).handler.convert(withPhoto);
    const retry = await setup(mock).handler.convert(withPhoto);
    const reference = await setup(mock).handler.convert({
        ...withPhoto, content: "![pic][screenshot]\n\n[screenshot]: </api/file/a.png?x=1&amp;y=2>"
    });
    assert.equal(writes.length, 1);
    assert.equal(first.body, '![pic](' + writes[0].slice(5) + ' "caption")');
    assert.equal(retry.body, first.body);
    assert.equal(reference.body, "![pic][screenshot]\n\n[screenshot]: <" + writes[0].slice(5) + ">");
    const label = "![pic\\](x [nested](https://other.test)]";
    const original = label + '(/api/file/a.png "title")';
    const localized = await setup(mock).handler.convert({...withPhoto, content: original});
    assert.equal(localized.body, label + '(' + writes[0].slice(5) + ' "title")');
});

test("media inside Markdown and HTML resolve in place while code, labels and remote links survive", async () => {
    const video = {id: 7, name: "clip.mp4", type: "video/mp4", path: "/api/file/clip.mp4", size: 4};
    const mock = {
        fetch: async url => url.endsWith("mp4")
            ? new Response("data", {headers: {"content-type": "video/mp4"}})
            : new Response(png, {headers: {"content-type": "image/png"}}),
        fetchSyncPost: async url => ({code: 0, data: url.endsWith("/readDir") ? [] : null})
    };
    const {handler} = setup(mock, {isHandleVideo: true});
    const inline = await handler.convert({...note, content: '![A "quote"](/api/file/clip.mp4)', attachments: [video]});
    assert.match(inline.body, /^<video controls src="assets\/[^"]+\.mp4" data-src="[^"]+" title="A &quot;quote&quot;"><\/video>$/);
    const fallback = await setup(mock).handler.convert({...note, content: "![movie](/api/file/clip.mp4)", attachments: [video]});
    assert.match(fallback.body, /^\[movie\]\(assets\/.+\.mp4\)$/);
    const html = [
        '<video controls poster="/api/file/a.png">',
        "  <source src='/api/file/clip.mp4'>",
        "</video>", "",
        '<img alt="text > src=/api/file/a.png" src="https://cdn.test/pic.png" data-src="/api/file/a.png">', "",
        '\x60<img src="/api/file/a.png">\x60'
    ].join("\n");
    const item = await handler.convert({...note, content: html, attachments: [photo, video]});
    const local = item.body.replace(/assets\/[^'"]+\.png/g, photo.path).replace(/assets\/[^'"]+\.mp4/g, video.path);
    assert.equal(local, html);
    assert.equal(item.body.split("assets/").length - 1, 3);
});

test("video settings and generic links apply to attachments without an inline location", async () => {
    const {handler} = setup({
        fetch: async url => new Response("data", {headers: {"content-type": url.endsWith(".MP4") ? "video/mp4" : "application/pdf"}}),
        fetchSyncPost: async url => ({code: 0, data: url.endsWith("/readDir") ? [] : null})
    }, {isHandleVideo: true, videoFormats: "webm; MP4"});
    const attachments = [
        {id: 1, name: "clip", type: "application/octet-stream", path: "/api/s3file/clip.MP4", size: "4"},
        {id: 2, name: "doc.pdf", type: "application/pdf", path: "/api/file/doc.pdf", size: 4}
    ];
    const item = await handler.convert({...note, content: "", attachments});
    assert.match(item.body, /<video controls src="assets\/.+\.mp4"/);
    assert.match(item.body, /\[doc.pdf\]\(assets\/.+\.pdf\)/);
});

test("rejected responses never replace an attachment or write a note", async () => {
    const responses = [
        new Response("not found", {status: 404}),
        new Response("<html>login</html>", {headers: {"content-type": "text/html"}}),
        new Response(Buffer.alloc(png.length), {headers: {"content-type": "image/png"}})
    ];
    for (const res of responses) {
        let calls = 0;
        const {handler} = setup({fetch: async () => res, fetchSyncPost: async () => { calls++; }});
        await assert.rejects(handler.convert(withPhoto));
        assert.equal(calls, 0);
    }
});

test("cancellation reaches the active download before any SiYuan write", async () => {
    const controller = new AbortController();
    let requestSignal;
    let calls = 0;
    const {importModule, config} = setup({
        async fetch(url, options) {
            requestSignal = options.signal;
            controller.abort();
            return new Response(png, {headers: {"content-type": "image/png"}});
        },
        async fetchSyncPost() { calls++; }
    });
    const {PluginBlinko} = importModule("@/controllers/plugin/blinko");
    await assert.rejects(PluginBlinko.run([withPhoto], config, "source", controller.signal));
    assert.equal(requestSignal.aborted, true);
    assert.equal(calls, 0);
});

test("foreign attachment origins are rejected before sending credentials and failed writes are retried", async () => {
    let attempts = 0;
    const {handler} = setup({
        fetch: async () => new Response(png, {headers: {"content-type": "image/png"}}),
        async fetchSyncPost(url) {
            if (url.endsWith("/readDir")) return {code: 404};
            attempts++;
            return attempts === 1 ? {code: -1, msg: "disk full"} : {code: 0};
        }
    });
    const external = {...photo, path: "https://other.test/api/file/a.png"};
    await assert.rejects(handler.convert({...withPhoto, attachments: [external]}), /地址|URL/);
    await assert.rejects(handler.convert(withPhoto), /disk full/);
    await handler.convert(withPhoto);
    assert.equal(attempts, 2);
});
