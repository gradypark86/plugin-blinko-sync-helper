import assert from "node:assert/strict";
import test from "node:test";
import {loadPlugin} from "./load.mjs";

function destination(handlers, base = {}) {
    const {importModule} = loadPlugin({
        async fetchSyncPost(url, args) {
            const fn = handlers[url.split("/").pop()];
            assert.ok(fn, "Unexpected SiYuan request " + url);
            return {code: 0, msg: "", data: await fn(args)};
        }
    });
    const {SyncDestination, SiYuanApiService} = importModule("@/controllers/siyuan");
    const {DEFAULT_CONFIG} = importModule("@/constants/config/default");
    const config = {...DEFAULT_CONFIG, base: {...DEFAULT_CONFIG.base, notebook: "book", ...base}};
    return {
        sync: new SyncDestination(config),
        link: name => SiYuanApiService.getDocumentIdByName(name, config)
    };
}

function blockResult(id) {
    return [{doOperations: [{id}]}];
}

test("a heading selects the correct section without claiming a handwritten list or the surrounding list", async () => {
    const children = [
        {id: "h1", type: "h", subType: "h1", content: "Today's notes"},
        {id: "h2", type: "h", subType: "h2", content: "Today's notes"},
        {id: "manual", type: "l", subType: "u"},
        {id: "end", type: "h", subType: "h2", content: "Other"}
    ];
    let sectionReads = 0;
    const {sync} = destination({
        getChildBlocks({id}) {
            if (id === "page") {
                sectionReads++;
                return children;
            }
            return [{id: id + "-item", type: "i"}];
        },
        insertBlock({nextID, data}) {
            assert.equal(nextID, "end");
            return blockResult(data === "- A" ? "listA" : "listB");
        }
    }, {dailyNoteHeading: "## Today's notes"});
    assert.equal(await sync.insertItem("page", "- A"), "listA-item");
    assert.equal(await sync.insertItem("page", "- B"), "listB-item");
    assert.equal(sectionReads, 1);
});

test("a missing heading appends the descending batch at the end and refuses an invalid insertion result", async () => {
    const {sync} = destination({
        getChildBlocks({id}) {
            if (id === "page") return [{id: "h", type: "h", content: "Unrelated"}];
            return [{type: id === "a" ? "i" : "p", id: "item"}];
        },
        appendBlock({parentID}) {
            assert.equal(parentID, "page");
            return blockResult("a");
        },
        insertBlock({nextID}) {
            assert.equal(nextID, "a");
            return blockResult("b");
        }
    }, {dailyNoteHeading: "Missing", memosSort: 0});
    assert.equal(await sync.insertItem("page", "- A"), "item");
    await assert.rejects(sync.insertItem("page", "- B"), /列表项|list item/);
});

test("daily notes use the original timestamp, preserve literal paths and reuse the page throughout a day", async () => {
    let paths = 0;
    const {sync} = destination({
        getNotebookConf: () => ({conf: {dailyNoteSavePath: '/snow/{{now | date "2006"}}/{{date "01-02" now}}'}}),
        renderSprig({template}) {
            paths++;
            const date = '(toDate "2006-01-02" "2026-10-02")';
            assert.equal(template, '/snow/{{' + date + ' | date "2006"}}/{{date "01-02" ' + date + '}}');
            return "/snow/2026-10-02";
        },
        getIDsByHPath: () => ["page"],
        setBlockAttrs({id, attrs}) {
            assert.equal(id, "page");
            assert.equal(attrs["custom-dailynote-20261002"], "20261002");
        }
    });
    assert.equal(await sync.getPage("2026-10-02T08:30:00"), "page");
    assert.equal(await sync.getPage("2026-10-02T20:30:00"), "page");
    assert.equal(paths, 1);
    await assert.rejects(sync.getPage("09:30"));
});

test("native daily templates request a specific day; earlier kernels use the absolute path from template search", async () => {
    const getNotebookConf = () => ({conf: {dailyNoteTemplatePath: "/folder/Inbox.md", dailyNoteSavePath: "/day"}});
    const native = destination({
        getNotebookConf,
        version: () => "3.9.1",
        getChildBlocks: () => [{type: "h", id: "heading", content: "Inbox"}],
        createDailyNote({date, notebook}) {
            assert.equal(date, "2026-10-02");
            assert.equal(notebook, "book");
            return {id: "day"};
        }
    }, {useTemplate: true});
    assert.equal(await native.sync.getPage("2026-10-02T08:30:00"), "day");

    const path = "/data/templates/folder/Inbox.md";
    const legacy = destination({
        getNotebookConf,
        version: () => "3.0.12",
        renderSprig: () => "/day",
        getIDsByHPath: () => [],
        searchTemplate: () => ({blocks: [{path: "/data/templates/Inbox.md"}, {path}]}),
        createDocWithMd: () => "day",
        render(args) {
            assert.equal(args.path, path);
            return {content: "rendered"};
        },
        prependBlock({data, dataType}) {
            assert.equal(dataType, "dom");
            assert.equal(data, "rendered");
            return blockResult("heading");
        },
        setBlockAttrs: () => null
    }, {useTemplate: true});
    assert.equal(await legacy.sync.getPage("2026-10-02T08:30:00"), "day");
});

test("retrying a template after an empty page was created restores it once, even with a hidden data directory", async () => {
    const page = [{type: "p", id: "empty"}];
    let attempts = 0;
    const {sync} = destination({
        getNotebookConf: () => ({conf: {dailyNoteTemplatePath: "/Inbox.md"}}),
        version: () => "3.9.1",
        createDailyNote: () => ({id: "day"}),
        getChildBlocks: () => page,
        getBlockKramdown: () => ({kramdown: '\u200d\n{: id="empty"}'}),
        searchTemplate: () => ({templates: [{path: "C:\\templates\\Inbox.md", relativePath: "Inbox.md"}]}),
        render() {
            if (++attempts === 1) throw new Error("Render failed");
            return {content: "Inbox"};
        },
        prependBlock() {
            page.unshift({id: "heading", type: "h"});
            return blockResult("heading");
        }
    }, {useTemplate: true});
    const date = "2026-10-02T08:30:00";
    await assert.rejects(sync.getPage(date), /Render failed/);
    assert.equal(await sync.getPage(date), "day");
    assert.equal(await sync.getPage(date), "day");
    assert.equal(page.length, 2);
});

test("document references escape quotes, respect the target notebook and reject ambiguous titles", async () => {
    const {link} = destination({
        getNotebookConf: () => ({conf: {refCreateSaveBox: "other"}}),
        sql({stmt}) {
            assert.match(stmt, /box='other'/);
            if (stmt.includes("Ambiguous")) return [{id: "first"}, {id: "second"}];
            assert.match(stmt, /content='Today''s plan'/);
            return [{id: "target"}];
        }
    });
    assert.equal(await link("Today's plan"), "target");
    await assert.rejects(link("Ambiguous"), /同名文档|Multiple documents/);
});
