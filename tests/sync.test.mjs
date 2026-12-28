import assert from "node:assert/strict";
import {test} from "node:test";
import {loadPlugin} from "./load.mjs";

const since = "2023-10-01 00:00:00";
const updatedAt = "2023-10-02T08:00:00.000Z";
const token = "synthetic-credential";

function note(id, fields = {}) {
    return {id, content: "Note " + id, createdAt: "2022-01-01T00:00:00Z", updatedAt, ...fields};
}

const fullPage = Array.from({length: 100}, (_, i) => note(i + 1));

// Exercise the real top-bar callback, account check, pager and config persistence.
// Capture the notes passed to the writer before any attachment or notebook writes.
function setup({base, filter, list = () => [], user = () => ({id: 7}), write} = {}) {
    const pages = [];
    const batches = [];
    const messages = [];
    const errors = [];
    const {importModule} = loadPlugin({
        config: {
            base: {host: "https://blinko.test/service/", token, notebook: "work", ...base},
            filter: {lastSyncTime: since, ...filter}
        },
        async fetchSyncPost(url, data) {
            if (url === "/api/notebook/lsNotebooks") {
                return {code: 0, data: {notebooks: [{id: "work"}, {id: "closed", closed: true}]}};
            }
            if (url === "/api/notification/pushMsg") messages.push(data.msg);
            else if (url === "/api/notification/pushErrMsg") errors.push(data.msg);
            else assert.fail("Unexpected SiYuan request " + url);
            return {code: 0};
        },
        async fetch(url, options) {
            assert.equal(options.headers.get("Authorization"), "Bearer " + token);
            let result;
            if (url === "https://blinko.test/service/api/v1/user/detail") {
                result = await user();
            } else {
                assert.equal(url, "https://blinko.test/service/api/v1/note/list");
                assert.equal(options.method, "POST");
                const body = JSON.parse(options.body);
                assert.equal(body.size, 100);
                assert.equal(body.isArchived, false);
                assert.equal(body.isRecycle, false);
                pages.push(body.page);
                result = await list(body.page, options.signal);
            }
            return result instanceof Response ? result : Response.json(result);
        }
    });
    const entry = importModule("@/index");
    const main = importModule("@/main");
    const {PluginBlinko} = importModule("@/controllers/plugin/blinko");
    PluginBlinko.run = async (notes, config, source) => {
        batches.push({notes, source});
        return write ? write(notes, config, source) : {};
    };
    const plugin = new entry.default();
    plugin.onload();
    return {plugin, entry, main, pages, batches, messages, errors};
}

test("all seven persisted filter modes select tagged, untagged and matching notes before writing", async () => {
    const rows = [
        note(1, {tags: [{tag: {name: "work"}}]}),
        note(2, {tags: [{tag: {name: "private"}}]}),
        note(3, {content: "\x60#work\x60"}),
        note(4, {content: "#topic/ideas"}),
        note(5, {tags: [{tag: {name: "ideas", metadata: {path: "topic/ideas"}}}]}),
        note(6, {isArchived: true}),
        note(7, {isRecycle: true}),
        note(8, {tags: [{tag: {name: "private"}}, {tag: {name: "work"}}]})
    ];
    const expected = [
        [1, 2, 3, 4, 5, 8], [3], [1, 2, 4, 5, 8], [1, 4, 5, 8], [2, 3], [1, 3, 4, 5, 8], [2]
    ];
    for (const [tagFilterMode, ids] of expected.entries()) {
        const filter = {tagFilterMode, tagList: " #work#；topic/ideas; "};
        const {plugin, batches, errors} = setup({filter, list: () => rows});
        await plugin.click();
        assert.deepEqual(errors, []);
        assert.deepEqual(batches[0].notes.map(row => row.id), ids, "Mode " + tagFilterMode);
    }
});

test("an old pinned note does not terminate pagination and overlapping rows use the latest edit", async () => {
    const pinned = note(999, {isTop: true, updatedAt: "2022-01-01T00:00:00Z"});
    const edited = note(99, {content: "Edited", updatedAt: "2023-10-03T04:00:00Z"});
    const {plugin, pages, batches} = setup({
        list: page => page === 1 ? [pinned, ...fullPage.slice(0, 99)] : [edited, note(100), note(101), note(99)]
    });
    await plugin.click();
    assert.deepEqual(pages, [1, 2]);
    const {notes} = batches[0];
    assert.deepEqual(notes.map(row => row.id).sort((a, b) => a - b), Array.from({length: 101}, (_, i) => i + 1));
    assert.deepEqual(notes.find(row => row.id === 99), edited);
});

test("a persisted cursor detects same-second edits and late arrivals without replaying unchanged notes", async () => {
    const boundary = note(1, {updatedAt: "2023-10-01T00:00:00"});
    const first = setup({filter: {lastSyncTime: "2023/10/01 00:00:00"}, list: () => [boundary, note(2)]});
    await first.plugin.click();
    assert.deepEqual(first.batches[0].notes, [boundary, note(2)]);
    const edit = note(2, {content: "Edited without a timestamp change"});
    const late = note(3, {updatedAt: "2023-10-01T01:00:00"});
    const {plugin, batches, errors} = setup({filter: first.plugin.saved.filter, list: () => [boundary, edit, late]});
    await plugin.click();
    await plugin.click();
    assert.deepEqual(errors, []);
    assert.equal(batches.length, 1);
    assert.deepEqual(batches[0].notes, [edit, late]);
});

test("changing a parent tag path updates the note even when its timestamp and leaf name are unchanged", async () => {
    let path = "work/ideas";
    const {plugin, batches, errors} = setup({
        list: () => [note(1, {tags: [{tag: {name: "ideas", metadata: {path}}}]})]
    });
    await plugin.click();
    path = "home/ideas";
    await plugin.click();
    await plugin.click();
    assert.deepEqual(errors, []);
    assert.deepEqual(batches.map(batch => batch.notes[0].tags[0].tag.metadata.path), ["work/ideas", "home/ideas"]);
});

test("a later duplicate excluded from the batch cannot leave a revision for an unwritten note", async () => {
    let archived = true;
    const {plugin, batches, errors} = setup({
        list(page) {
            if (page === 1) return fullPage;
            return archived ? [note(1, {isArchived: true})] : [];
        }
    });
    await plugin.click();
    assert.deepEqual(batches[0].notes, fullPage.slice(1));
    assert.equal(plugin.saved.filter.syncProgress.revisions["1"], undefined);
    archived = false;
    await plugin.click();
    assert.deepEqual(errors, []);
    assert.deepEqual(batches[1].notes, [note(1)]);
});

test("missing references survive a reload and only their affected sources replay when targets arrive", async () => {
    const rows = [
        note(1, {references: [{toNoteId: 3}]}),
        note(2, {content: "![[notes/4]]"})
    ];
    const missing = {"1": ["3"], "2": ["4"]};
    const first = setup({list: () => rows, write: () => missing});
    await first.plugin.click();
    assert.deepEqual(first.plugin.saved.filter.syncProgress.pendingReferences, missing);

    const {plugin, batches, errors} = setup({filter: first.plugin.saved.filter, list: () => rows});
    rows.push(note(5));
    await plugin.click();
    assert.deepEqual(plugin.saved.filter.syncProgress.pendingReferences, missing);
    rows.push(note(3));
    await plugin.click();
    assert.deepEqual(plugin.saved.filter.syncProgress.pendingReferences, {"2": ["4"]});
    rows.push(note(4));
    await plugin.click();
    await plugin.click();
    assert.deepEqual(errors, []);
    assert.deepEqual(plugin.saved.filter.syncProgress.pendingReferences, {});
    assert.deepEqual(batches.map(batch => batch.notes.map(row => row.id).sort()), [[5], [1, 3], [2, 4]]);
});

test("account, destination, filter and formatting changes rescan only from the chosen lower bound", async () => {
    let id = 7;
    const lowerBound = "2023-09-15 00:00:00";
    const old = note(1, {content: "#work", updatedAt: "2023-09-16T00:00:00Z"});
    const excluded = note(3, {content: "#work", updatedAt: "2022-01-01T00:00:00Z"});
    const {plugin, batches, errors} = setup({
        list: () => [old, note(2), excluded], user: () => ({id}), filter: {tagList: "work"}
    });
    await plugin.saveSetting("filter", "lastSyncTime", lowerBound);
    await plugin.click();
    id++;
    await plugin.click();
    await plugin.saveSetting("base", "docPath", "/Archive");
    await plugin.click();
    await plugin.saveSetting("filter", "tagFilterMode", 3);
    await plugin.click();
    await plugin.saveSetting("advanced", "isHandleHref", true);
    await plugin.click();
    await plugin.saveSetting("base", "resourceSavePath", "assets/other");
    await plugin.click();
    assert.deepEqual(errors, []);
    assert.deepEqual(batches.map(batch => batch.notes.map(row => row.id)), [[1, 2], [1, 2], [1, 2], [1], [1], [1]]);
    assert.equal(plugin.saved.filter.syncProgress.since, lowerBound);
    assert.notEqual(batches[0].source, batches[1].source);
    assert.equal(batches[1].source, batches[2].source);
});

test("token checks use the draft credentials and redact them from errors", async () => {
    let offline = false;
    const {main, errors, messages, pages} = setup({
        user() {
            if (offline) throw new Error("Network error <" + token + ">");
            return {id: 7};
        }
    });
    const draft = {base: {host: "https://blinko.test/service", token: "  " + token + " "}};
    await main.checkAccessToken(draft);
    offline = true;
    await main.checkAccessToken(draft);
    assert.match(messages[0], /校验通过|Token verified/);
    assert.match(errors[0], /Network error/);
    assert.ok(!errors[0].includes(token));
    assert.doesNotMatch(errors[0], /[<>]/);
    assert.deepEqual(pages, []);
});

test("invalid filters, dates and closed notebooks stop before contacting Blinko", async () => {
    const cases = [
        {filter: {tagFilterMode: 3, tagList: " ;；# "}},
        {filter: {lastSyncTime: "2023-02-30 00:00:00"}},
        {base: {notebook: "closed"}}
    ];
    for (const options of cases) {
        let requests = 0;
        const {plugin, errors} = setup({...options, user: () => ({id: ++requests})});
        await plugin.click();
        assert.equal(errors.length, 1);
        assert.equal(requests, 0);
        assert.equal(plugin.saved, undefined);
    }
});

test("authentication, malformed responses and repeated pages report failure without checkpointing", async () => {
    const cases = [
        [{user: () => new Response("", {status: 401})}, /401/],
        [{user: () => ({})}, /账号|account/],
        [{list: () => new Response("<html>")}, /格式错误|Invalid Blinko response/],
        [{list: () => ({items: []})}, /列表格式错误|Invalid Blinko note list/],
        [{list: () => [note(1, {updatedAt: "invalid"})]}, /时间格式错误|timestamp/],
        [{list: page => page <= 2 ? fullPage : []}, /重复|repeated/]
    ];
    for (const [options, error] of cases) {
        const {plugin, entry, batches, messages, errors} = setup(options);
        await plugin.click();
        assert.match(errors[0], error);
        assert.deepEqual(messages, []);
        assert.deepEqual(batches, []);
        assert.equal(plugin.saved, undefined);
        assert.equal(entry.pluginConfigData.filter.lastSyncTime, since);
        assert.equal(entry.topBarElement.innerHTML, "");
    }
});

test("a timeout while reading a successful response body leaves the checkpoint untouched", async t => {
    const timer = globalThis.setTimeout;
    t.mock.method(globalThis, "setTimeout", (callback, ms, ...args) => {
        if (ms !== 60000) return timer(callback, ms, ...args);
        return timer(callback, 0);
    });
    const {plugin, errors, batches, entry} = setup({
        list(page, signal) {
            return new Response(new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode("["));
                    signal.addEventListener("abort", () => controller.error(signal.reason), {once: true});
                }
            }));
        }
    });
    await plugin.click();
    assert.match(errors[0], /超时|timed out/);
    assert.equal(plugin.saved, undefined);
    assert.equal(entry.pluginConfigData.filter.lastSyncTime, since);
    assert.deepEqual(batches, []);
});

test("a failing second page discards the partial batch and a retry starts at page one", async () => {
    let failed = true;
    const {plugin, pages, batches, errors} = setup({
        list(page) {
            if (page === 1) return fullPage;
            return failed ? new Response("", {status: 503}) : [note(101)];
        }
    });
    await plugin.click();
    assert.match(errors[0], /503/);
    assert.equal(plugin.saved, undefined);
    assert.deepEqual(batches, []);
    failed = false;
    await plugin.click();
    assert.deepEqual(pages, [1, 2, 1, 2]);
    assert.equal(batches[0].notes.length, 101);
    assert.equal(Object.keys(plugin.saved.filter.syncProgress.revisions).length, 101);
});

test("a disabled startup check skips requests and an empty sync keeps its cursor", async () => {
    const {plugin, pages, batches, errors, messages} = setup({base: {checkSyncMemos: 0}});
    await plugin.onLayoutReady();
    assert.deepEqual(pages, []);
    await plugin.click();
    assert.deepEqual(pages, [1]);
    assert.deepEqual(batches, []);
    assert.deepEqual(errors, []);
    assert.match(messages[0], /暂无新数据|No new notes/);
    assert.equal(plugin.saved, undefined);
});

test("a failed writer leaves the cursor retryable and a second click cannot start a competing write", async () => {
    const entered = Promise.withResolvers();
    const pending = Promise.withResolvers();
    const {plugin, main, batches, errors} = setup({
        list: () => [note(1)],
        write() {
            if (batches.length > 1) return {};
            entered.resolve();
            return pending.promise;
        }
    });
    const sync = plugin.click();
    await entered.promise;
    assert.equal(main.isSyncing(), true);
    await plugin.click();
    await assert.rejects(plugin.saveSetting("base", "docPath", "/Other"));
    assert.equal(batches.length, 1);
    pending.reject(new Error("write rejected"));
    await sync;
    assert.match(errors[0], /write rejected/);
    assert.equal(main.isSyncing(), false);
    assert.equal(plugin.saved, undefined);
    await plugin.click();
    assert.equal(batches.length, 2);
    assert.deepEqual(batches[0], batches[1]);
    assert.ok(plugin.saved.filter.syncProgress);
});

test("a failed checkpoint never announces success or hides the batch on retry", async () => {
    const {plugin, entry, batches, messages, errors} = setup({list: () => [note(1)]});
    const save = plugin.saveData;
    plugin.saveData = async () => { throw new Error("disk full"); };
    await plugin.click();
    assert.equal(errors.length, 1);
    assert.deepEqual(messages, []);
    assert.equal(entry.pluginConfigData.filter.lastSyncTime, since);
    assert.equal(entry.pluginConfigData.filter.syncProgress, undefined);
    plugin.saveData = save;
    await plugin.click();
    assert.equal(batches.length, 2);
    assert.deepEqual(batches[0], batches[1]);
    assert.ok(plugin.saved.filter.syncProgress);
});

test("a late startup check cannot replace the manual sync result", async () => {
    const entered = Promise.withResolvers();
    const pending = Promise.withResolvers();
    const {plugin, entry, pages, batches, errors, messages} = setup({
        list(page, signal) {
            if (pages.length > 1) return [note(1)];
            entered.resolve(signal);
            return pending.promise;
        }
    });
    const startup = plugin.onLayoutReady();
    const request = await entered.promise;
    await plugin.click();
    const completedIcon = entry.topBarElement.innerHTML;
    pending.resolve([note(2)]);
    await startup;
    assert.equal(request.aborted, true);
    assert.deepEqual(errors, []);
    assert.deepEqual(batches[0].notes, [note(1)]);
    assert.equal(messages.length, 1);
    assert.equal(entry.topBarElement.innerHTML, completedIcon);
});

test("disabling during a request discards its late response", async () => {
    const entered = Promise.withResolvers();
    const pending = Promise.withResolvers();
    const {plugin, main, batches, messages, errors} = setup({
        list(page, signal) {
            entered.resolve(signal);
            return pending.promise;
        }
    });
    const sync = plugin.click();
    const request = await entered.promise;
    plugin.onunload();
    pending.resolve([note(1)]);
    await sync;
    assert.equal(request.aborted, true);
    assert.equal(main.isSyncing(), false);
    assert.deepEqual(batches, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(messages, []);
    assert.equal(plugin.saved, undefined);
});
