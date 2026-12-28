import assert from "node:assert/strict";
import {test} from "node:test";
import {loadPlugin} from "./load.mjs";

function setup(config) {
    const messages = [];
    const {importModule} = loadPlugin({config, showMessage: text => messages.push(text)});
    const entry = importModule("@/index");
    const plugin = new entry.default();
    plugin.onload();
    return {entry, plugin, messages};
}

test("concurrent callers share initialization and can retry a failed config read", async () => {
    const {entry, plugin, messages} = setup();
    const read = Promise.withResolvers();
    let loads = 0;
    plugin.loadData = () => {
        loads++;
        return read.promise;
    };
    const ready = plugin.onLayoutReady();
    const click = plugin.click();
    const setting = plugin.openSetting();
    assert.equal(loads, 1);
    read.reject(new Error("storage offline"));
    await Promise.all([ready, click, setting]);
    assert.equal(messages.length, 1);
    assert.equal(plugin.saved, undefined);
    assert.equal(entry.pluginConfigData, undefined);
    plugin.loadData = async () => JSON.stringify({base: {notebook: "saved", checkSyncMemos: 0}});
    await plugin.onLayoutReady();
    assert.equal(entry.pluginConfigData.base.notebook, "saved");
    assert.equal(entry.pluginConfigData.filter.tagFilterMode, 0);
});

test("an edit waits for the stored config and skips malformed data", async () => {
    const {entry, plugin} = setup("invalid json");
    await assert.rejects(plugin.saveSetting("base", "docPath", "/Work"));
    assert.equal(plugin.saved, undefined);
    const read = Promise.withResolvers();
    plugin.loadData = () => read.promise;
    const write = plugin.saveSetting("base", "docPath", "/Work");
    assert.equal(plugin.saved, undefined);
    read.resolve({base: {notebook: "saved"}});
    await write;
    assert.equal(entry.pluginConfigData.base.docPath, "/Work");
    assert.equal(plugin.saved.base.notebook, "saved");
});

test("a late read from a disabled plugin cannot replace settings after re-enabling", async () => {
    const {entry, plugin} = setup();
    const read = Promise.withResolvers();
    plugin.loadData = () => read.promise;
    const loading = plugin.onLayoutReady();
    plugin.onunload();
    plugin.onload();
    plugin.loadData = async () => ({base: {notebook: "new"}});
    await plugin.waitForSettings();
    read.resolve({base: {notebook: "old"}});
    await loading;
    assert.equal(entry.pluginConfigData.base.notebook, "new");
});

test("writes are serialized, snapshot their input and keep a newer cursor during unrelated edits", async () => {
    const {entry, plugin} = setup();
    await plugin.waitForSettings();
    const first = Promise.withResolvers();
    const writes = [];
    plugin.saveData = async (name, next) => {
        writes.push(next);
        if (writes.length === 1) await first.promise;
    };
    const snapshot = structuredClone(entry.pluginConfigData);
    snapshot.filter.lastSyncTime = "2026-10-01 18:02:00";
    snapshot.filter.syncScope = "source";
    snapshot.filter.syncProgress = {revisions: {"7": "first"}};
    const checkpoint = plugin.updateConfig(snapshot);
    snapshot.filter.syncProgress.revisions["7"] = "mutated";
    const edit = plugin.saveSetting("base", "docPath", "/Work");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes.length, 1);
    assert.equal(entry.pluginConfigData.filter.syncScope, undefined);
    first.resolve();
    await Promise.all([checkpoint, edit]);
    assert.equal(writes.length, 2);
    assert.equal(writes[0].base.docPath, "");
    assert.equal(writes[1].base.docPath, "/Work");
    assert.equal(entry.pluginConfigData.filter.syncScope, "source");
    assert.equal(entry.pluginConfigData.filter.syncProgress.revisions["7"], "first");
    await assert.rejects(plugin.saveSetting("filter", "lastSyncTime", "bad date"));
    assert.equal(writes.length, 2);
    await plugin.saveSetting("filter", "lastSyncTime", "2026-01-01 00:00:00");
    assert.equal(entry.pluginConfigData.filter.syncScope, undefined);
    assert.equal(entry.pluginConfigData.filter.syncProgress, undefined);
});

test("failed saves leave the committed config intact and allow subsequent edits", async () => {
    const {entry, plugin} = setup({base: {host: "https://old.invalid"}});
    await plugin.waitForSettings();
    const initial = entry.pluginConfigData;
    const next = structuredClone(initial);
    next.filter.lastSyncTime = "2026-10-01 18:02:00";
    plugin.saveData = async () => { throw new Error("disk full"); };
    await assert.rejects(plugin.updateConfig(next));
    await assert.rejects(plugin.saveSetting("base", "host", "https://new.invalid"));
    assert.equal(entry.pluginConfigData, initial);
    plugin.saveData = async () => {};
    await plugin.saveSetting("base", "notebook", "work");
    assert.equal(entry.pluginConfigData.base.host, "https://old.invalid");
    assert.equal(entry.pluginConfigData.base.notebook, "work");
    assert.notEqual(entry.pluginConfigData.filter.lastSyncTime, next.filter.lastSyncTime);
});

test("returned storage error codes stop an edit, config read and uninstall", async () => {
    const error = {code: -1, msg: "storage offline"};
    const {plugin, entry, messages} = setup(error);
    await assert.rejects(plugin.waitForSettings());
    plugin.loadData = async () => ({base: {notebook: "previous"}});
    await plugin.waitForSettings();
    plugin.saveData = async () => error;
    await assert.rejects(plugin.saveSetting("base", "notebook", "next"));
    assert.equal(entry.pluginConfigData.base.notebook, "previous");
    plugin.removeData = async () => error;
    await plugin.uninstall();
    assert.equal(messages.length, 2);
});

test("uninstall waits for a pending write and reports removal failure", async () => {
    const {plugin, messages} = setup();
    await plugin.waitForSettings();
    const saving = Promise.withResolvers();
    const order = [];
    plugin.saveData = async () => {
        await saving.promise;
        order.push("save");
    };
    plugin.removeData = async () => {
        order.push("remove");
        throw new Error("read only");
    };
    const write = plugin.saveSetting("debug", "isDebug", true);
    await new Promise(resolve => setImmediate(resolve));
    const remove = plugin.uninstall();
    saving.resolve();
    await Promise.all([write, remove]);
    assert.deepEqual(order, ["save", "remove"]);
    assert.equal(messages.length, 1);
});
