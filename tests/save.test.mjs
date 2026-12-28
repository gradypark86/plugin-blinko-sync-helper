import assert from "node:assert/strict";
import test from "node:test";
import {loadPlugin} from "./load.mjs";

const note = {
    id: "42", title: "10:00", body: "Imported text", references: [], embeds: [],
    createdAt: "2026-10-01T02:00:00Z", updatedAt: "2026-10-02T02:00:00Z"
};
const legacy = {id: "old", type: "i", root_id: "page", hpath: "/Inbox", ial: '{: custom-blinko-id="42"}'};
const cleared = {id: "old", attrs: {"custom-blinko-id": "", "custom-blinko-uid": ""}};

function setup(handlers, {plan = "sameDoc", confirm} = {}) {
    const calls = [];
    const {importModule} = loadPlugin({
        confirm,
        async fetchSyncPost(url, args) {
            const method = url.split("/").pop();
            calls.push(method);
            if (method === "flushTransaction") return {code: 0};
            assert.ok(handlers[method], "Unexpected SiYuan request " + url);
            const data = await handlers[method](args);
            return data?.code === undefined ? {code: 0, data} : data;
        }
    });
    const {DataSaveBlinko} = importModule("@/controllers/plugin/blinko/data-save");
    const {destinationKey, readMappings} = importModule("@/controllers/plugin/blinko/mappings");
    const {syncPlanKey} = importModule("@/constants/components/select");
    const {DEFAULT_CONFIG} = importModule("@/constants/config/default");
    const config = structuredClone(DEFAULT_CONFIG);
    Object.assign(config.base, {notebook: "User's book", docPath: "/Inbox", syncPlan: syncPlanKey[plan]});
    const dest = destinationKey(config);
    return {
        calls,
        current: {...legacy, id: "current", ial: '{: custom-blinko-id="42" custom-blinko-uid="42" ' +
            'custom-blinko-source="account" custom-blinko-root="page" custom-blinko-dest="' + dest + '"}'},
        read: (...ids) => readMappings(config, "account", new Set(ids)),
        save: (items = [note], signal) => DataSaveBlinko.run(items, config, "account", signal)
    };
}

test("read past a full SQL page using the last block ID, including the two boundary records", async () => {
    let cursor = "";
    const {read, calls, current} = setup({
        sql({stmt}) {
            assert.match(stmt, /box='User''s book'/);
            assert.ok(stmt.includes("id>'" + cursor + "'"));
            const size = Number(stmt.match(/ORDER BY id LIMIT (\d+)/i)[1]);
            if (cursor) return [{...current, id: "zz", ial: current.ial.replaceAll('"42"', '"854"')}];
            const rows = Array.from({length: size}, (_, i) => ({...legacy, id: "b" + String(i).padStart(5, "0")}));
            cursor = rows.at(-1).id;
            rows[size - 1] = {...current, id: cursor};
            return rows;
        }
    });
    const result = await read("42", "854");
    assert.deepEqual(calls, ["flushTransaction", "sql", "sql"]);
    assert.equal(result.current.get("42").id, cursor);
    assert.equal(result.current.get("854").id, "zz");
    assert.equal(result.legacy.size, 0);
});

test("incomplete, failed or stalled SQL reads stop the save before any write", async () => {
    for (const [response, reason] of [
        [{code: 0, truncated: true, data: []}, /截断|truncated/],
        [{code: -1, msg: "index failed"}, /index failed/],
        [{code: 0, data: null}, /查询结果无效|Invalid SiYuan/]
    ]) {
        const {save, calls} = setup({sql: () => response});
        await assert.rejects(save(), reason);
        assert.deepEqual(calls, ["flushTransaction", "sql"]);
    }
    const {save, calls} = setup({
        sql({stmt}) {
            assert.ok(calls.length <= 3);
            return Array(Number(stmt.match(/LIMIT (\d+)/i)[1])).fill({id: "same", ial: ""});
        }
    });
    await assert.rejects(save(), /分页|pagination/);
});

test("scope mappings to requested Blinko IDs, source and destination, preferring verified ownership", async () => {
    const {read, current} = setup({sql: () => [
        {...legacy, ial: '{: custom-memo-id="46"}'},
        {...legacy, ial: '{: custom-blinko-id="43"}', hpath: "/Other"},
        {...legacy, ial: '{: custom-blinko-uid="44"}'},
        {...legacy, ial: '{: custom-blinko-id="45"}'},
        {...current, ial: current.ial.replace("account", "another-account")},
        {...current, ial: current.ial.replace('dest="', 'dest="another-')},
        legacy, current
    ]});
    const result = await read("42", "43", "44", "46");
    assert.deepEqual([...result.current], [["42", current]]);
    assert.deepEqual([...result.legacy.keys()], ["44"]);
});

test("duplicate owners, conflicting UIDs, and container or paragraph mappings require review", async () => {
    const {current} = setup({});
    for (const rows of [
        [current, {...current, id: "copy"}],
        [{...current, ial: current.ial.replace('uid="42"', 'uid="43"')}],
        [{...current, type: "l"}], [{...current, type: "p"}]
    ]) {
        const {read} = setup({sql: () => rows});
        await assert.rejects(read("42"), /42/);
    }
});

test("a block moved to another document is rejected during lookup or the final ownership check", async () => {
    const {current} = setup({});
    const moved = setup({sql: () => [{...current, root_id: "other-page"}]});
    await assert.rejects(moved.save(), /42/);
    assert.deepEqual(moved.calls, ["flushTransaction", "sql"]);

    const changed = setup({
        sql: () => [current],
        getBlockAttrs: () => ({...block(current.ial).attrs, "custom-blinko-root": "other-page"})
    });
    await assert.rejects(changed.save(), /冲突|conflict/);
    assert.deepEqual(changed.calls, ["flushTransaction", "sql", "getBlockAttrs"]);
});

test("legacy migration only asks about incoming records and cancellation prevents all writes", async () => {
    const {save, calls} = setup({
        sql: () => [legacy, {...legacy, id: "linked", ial: '{: custom-blinko-id="854"}'}]
    }, {
        confirm(title, message, accept, cancel) {
            assert.match(message, /42/);
            assert.doesNotMatch(message, /854/);
            cancel();
        }
    });
    await assert.rejects(save([{...note, references: ["854"]}]), /取消|cancel/);
    assert.deepEqual(calls, ["flushTransaction", "sql"]);
});

test("aborting while resolving a legacy target prevents a stale confirmation dialog", async () => {
    const controller = new AbortController();
    const {save} = setup({
        sql: () => [{...legacy, type: "l"}],
        getChildBlocks() {
            controller.abort();
            return [{id: "first", type: "i"}];
        },
        getBlockAttrs: () => ({})
    }, {confirm: () => assert.fail("Sync was already stopped")});
    await assert.rejects(save([note], controller.signal), /abort|取消|cancel/i);
});

test("ambiguous legacy lists and paragraphs owned by other notes are never offered for replacement", async () => {
    const children = ["first", "other", "manual"].map(id => ({id, type: "i"}));
    const paragraph = {...legacy, type: "p", parent_id: "item"};
    for (const [rows, parent] of [
        [[legacy, {...legacy, id: "copy"}]],
        [[{...legacy, ial: '{: custom-blinko-id="42" custom-blinko-uid="43"}'}]],
        [[{...legacy, ial: '{: custom-blinko-id="42" custom-memo-id="42"}'}]],
        [[{...legacy, type: "l"}]],
        [[paragraph], '{: custom-blinko-uid="99"}'],
        [[paragraph], '{: custom-blinko-dest="other"}'],
        [[paragraph], '{: custom-memo-id="42"}']
    ]) {
        const {save} = setup({
            sql: ({stmt}) => stmt.includes("id='item'") ? [{type: "i", ial: parent}] : rows,
            getChildBlocks: () => children,
            getBlockAttrs: ({id}) => id === "other" ? {"custom-blinko-id": "43"} : {}
        }, {confirm: () => assert.fail("Cannot confirm an ambiguous owner")});
        await assert.rejects(save(), /42/);
    }
});

function result(id) {
    return [{doOperations: [{id}]}];
}

// Recreate SiYuan's persisted attributes from the Markdown sent by the writer.
function block(data) {
    const ial = data.match(/\{: custom-blinko-[^}]+\}/)[0];
    const attrs = {};
    for (const [, key, value] of ial.matchAll(/ (custom-blinko-[\w-]+)="([^"]+)"/g)) attrs[key] = value;
    return {
        data, attrs,
        get ial() {
            return "{: " + Object.entries(attrs).map(([key, value]) => key + '="' + value + '"').join(" ") + "}";
        },
        get kramdown() {
            return this.data.replace(ial, this.ial);
        }
    };
}

test("ownership is rechecked immediately before an update and after inserting the managed item", async () => {
    for (const key of ["custom-blinko-uid", "custom-blinko-dest", "custom-blinko-source"]) {
        let stored;
        const {save, current} = setup({
            sql: () => stored ? [current] : [],
            getIDsByHPath: () => ["page"],
            appendBlock({data}) {
                stored = block(data);
                return result("list");
            },
            getChildBlocks: () => [{id: "current", type: "i"}],
            getBlockAttrs: () => ({...stored.attrs, [key]: "changed"})
        });
        await assert.rejects(save(), /冲突|conflict/);
        await assert.rejects(save(), /冲突|conflict/);
    }
});

test("cycles resolve in one batch and only unresolved references and embeds are queued for retry", async () => {
    const items = new Map();
    const {save, calls} = setup({
        sql: () => [],
        getIDsByHPath: () => ["page"],
        appendBlock({data}) {
            const saved = block(data);
            const id = saved.attrs["custom-blinko-id"];
            items.set("item-" + id, saved);
            return result("list-" + id);
        },
        getChildBlocks: ({id}) => [{type: "i", id: id.replace("list-", "item-")}],
        getBlockAttrs: ({id}) => items.get(id).attrs,
        getBlockKramdown: ({id}) => ({kramdown: items.get(id).kramdown}),
        setBlockAttrs: ({id, attrs}) => Object.assign(items.get(id).attrs, attrs),
        updateBlock({id, data}) {
            assert.equal(id, "item-42");
            items.set(id, block(data));
            return result(id);
        }
    });
    function linked(id, target) {
        const body = "[[notes/" + target + "]]";
        return {...note, id, body, references: [target], inlineRelations: [{start: 0, end: body.length, id: target}]};
    }
    const later = linked("43", "42");
    later.references.push("43", "854");
    later.embeds = ["854", "855"];
    const missing = await save([later, linked("42", "43")]);
    assert.deepEqual(missing, {"43": ["854", "855"]});
    assert.deepEqual([...items.keys()], ["item-42", "item-43"]);
    assert.ok(items.get("item-42").data.includes('((item-43 "Blinko 43"))'));
    assert.ok(items.get("item-43").data.includes('((item-42 "Blinko 42"))'));
    assert.equal(items.get("item-42").attrs["custom-blinko-root"], "page");
    assert.equal(calls.filter(method => method === "sql").length, 1);
    assert.equal(calls.filter(method => method === "getIDsByHPath").length, 1);
});

for (const order of ["ascending", "descending"]) {
    test("a legacy " + order + " list migrates only its unmarked item and retries interrupted cleanup", async () => {
        const children = [{id: "target", type: "i"}, {id: "other", type: "i"}];
        if (order === "descending") children.reverse();
        const old = {"custom-blinko-id": "42"};
        let saved;
        let attempts = 0;
        let prompts = 0;
        const {save, calls} = setup({
            sql() {
                const rows = [];
                if (old["custom-blinko-id"]) rows.push({...legacy, type: "l"});
                if (saved) rows.push({...legacy, id: "target", parent_id: "old", ial: saved.ial});
                return rows;
            },
            getChildBlocks: () => children,
            getBlockAttrs({id}) {
                if (id === "old") return old;
                if (id === "other") return {"custom-blinko-id": "43"};
                assert.equal(id, "target");
                return saved?.attrs || {};
            },
            updateBlock({id, data}) {
                assert.equal(id, "target");
                saved = block(data);
                return result(id);
            },
            getBlockKramdown: () => ({kramdown: saved.kramdown}),
            setBlockAttrs({id, attrs}) {
                if (id === "target") return Object.assign(saved.attrs, attrs);
                assert.deepEqual({id, attrs}, cleared);
                assert.ok(saved.attrs["custom-blinko-snapshot"]);
                if (++attempts === 1) return {code: -1, msg: "cleanup failed"};
                Object.assign(old, attrs);
            }
        }, {confirm(title, message, accept) {
            prompts++;
            assert.match(message, /siyuan:\/\/blocks\/target/);
            accept();
        }});
        await assert.rejects(save(), /cleanup failed/);
        assert.match(saved.data, /10:00\n\n  Imported text/);
        assert.equal(saved.attrs["custom-blinko-migrated-from"], "old");
        assert.equal(saved.attrs["custom-blinko-root"], "page");
        await save();
        await save();
        assert.deepEqual(old, cleared.attrs);
        assert.equal(prompts, 1);
        assert.equal(attempts, 2);
        assert.equal(calls.filter(method => method === "updateBlock").length, 1);
    });
}

test("recovery only clears the original container when its ownership still matches", async () => {
    const {current} = setup({});
    const item = {...current, ial: current.ial.replace("}", ' custom-blinko-migrated-from="old"}')};
    const container = {...legacy, type: "l"};
    const unrelated = setup({sql: () => [container, {...item, parent_id: "different-list"}]});
    assert.equal((await unrelated.read("42")).cleanup.size, 0);
    const changed = setup({
        sql: () => [container, {...item, parent_id: "old"}],
        getBlockAttrs({id}) {
            assert.equal(id, "old");
            return {"custom-blinko-id": "42", "custom-blinko-source": "other-owner"};
        }
    });
    await assert.rejects(changed.save(), /冲突|conflict/);
    assert.equal(changed.calls.includes("setBlockAttrs"), false);
});

test("legacy documents nested by the old date format keep their annotations and receive one managed block", async () => {
    let saved;
    const changes = [];
    const document = {...legacy, type: "d", root_id: "old", hpath: "/Inbox/2026/10/02/Old & <Title>"};
    const {save} = setup({
        sql: () => [document, {...document, id: "unrelated", hpath: "/Inbox2/2026/10/02"}],
        appendBlock({parentID, data}) {
            assert.equal(parentID, "old");
            saved = block(data);
            return result("managed");
        },
        getBlockAttrs: ({id}) => id === "old" ? {"custom-blinko-id": "42"} : saved.attrs,
        getBlockKramdown: () => ({kramdown: saved.kramdown}),
        setBlockAttrs: args => changes.push(args)
    }, {plan: "singleDoc", confirm(title, message, accept) {
        assert.ok(message.includes("/Inbox/2026/10/02/Old &amp; &lt;Title&gt;"));
        assert.doesNotMatch(message, /Inbox2/);
        accept();
    }});
    await save();
    assert.match(saved.data, /^\{\{\{row\n\nImported text\n\n\}\}\}/);
    assert.equal(changes[0].id, "managed");
    assert.equal(changes[0].attrs["custom-blinko-root"], "old");
    assert.deepEqual(changes[1], cleared);
});

test("edits after a failed snapshot need review on restart, including edits made during confirmation", async () => {
    let saved;
    let attempts = 0;
    const handlers = {
        sql: () => saved ? [{...legacy, id: "managed", ial: saved.ial}] : [],
        getIDsByHPath: () => ["page"],
        appendBlock({data}) {
            saved = block(data);
            return result("list");
        },
        getChildBlocks: () => [{type: "i", id: "managed"}],
        getBlockAttrs: () => saved.attrs,
        getBlockKramdown: () => ({kramdown: saved.kramdown}),
        setBlockAttrs({attrs}) {
            if (++attempts === 1) return {code: -1, msg: "snapshot failed"};
            Object.assign(saved.attrs, attrs);
        }
    };
    const first = setup(handlers);
    await assert.rejects(first.save(), /snapshot failed/);
    saved.data += "\n\n  Local annotation";
    await assert.rejects(first.save(), /冲突|conflict/);
    assert.equal(attempts, 1);

    // A new module graph loses the in-memory checksum but keeps the SiYuan block.
    let prompts = 0;
    const restarted = setup(handlers, {
        confirm(title, message, accept, cancel) {
            assert.match(message, /siyuan:\/\/blocks\/managed/);
            prompts++;
            if (prompts === 1) return cancel();
            if (prompts === 2) saved.data += "\n\n  Another edit";
            accept();
        }
    });
    await assert.rejects(restarted.save(), /冲突|conflict/);
    await assert.rejects(restarted.save(), /冲突|conflict/);
    assert.equal(attempts, 1);
    await restarted.save();
    assert.equal(prompts, 3);
    assert.equal(attempts, 2);
    assert.ok(saved.attrs["custom-blinko-snapshot"]);
    assert.equal(saved.attrs["custom-blinko-root"], "page");
    assert.match(saved.data, /Local annotation\s+Another edit/);
    assert.equal(restarted.calls.includes("appendBlock"), false);
});

test("a retry repairs an interrupted snapshot, repeated title changes work, and manual edits are protected", async () => {
    let stored;
    let path;
    let interrupted = true;
    const {save, calls} = setup({
        sql: () => stored ? [{id: "managed", type: "s", root_id: "page", hpath: path, path: "/page.sy", ial: stored.ial}] : [],
        createDocWithMd(args) {
            path = args.path;
            stored = block(args.markdown);
            return "page";
        },
        getChildBlocks: () => [{id: "managed", type: "s"}],
        getBlockAttrs: () => ({...stored.attrs}),
        getBlockKramdown: () => ({kramdown: stored.kramdown}),
        setBlockAttrs({attrs}) {
            if (interrupted) {
                interrupted = false;
                return {code: -1, msg: "disk full"};
            }
            Object.assign(stored.attrs, attrs);
        },
        updateBlock({id, data}) {
            assert.equal(id, "managed");
            stored = block(data);
            return result(id);
        },
        renameDoc(args) {
            assert.equal(args.path, "/page.sy");
            path = "/Inbox/" + args.title;
        }
    }, {plan: "singleDoc"});

    await assert.rejects(save(), /disk full/);
    await save();
    await save();
    assert.ok(stored.attrs["custom-blinko-snapshot"]);
    assert.equal(stored.attrs["custom-blinko-root"], "page");
    assert.equal(calls.filter(method => method === "createDocWithMd").length, 1);
    assert.equal(calls.includes("updateBlock"), false);
    await save([{...note, title: "11:00 / 12:00"}]);
    assert.equal(path, "/Inbox/11:00 ／ 12:00 · 42");
    path = "/Inbox/User title";
    await save([{...note, title: "13:00"}]);
    assert.equal(path, "/Inbox/User title");
    stored.data = stored.data.replace("Imported text", "Local edit");
    await assert.rejects(save([{...note, body: "Changed remotely"}]), /冲突|conflict/);
    assert.match(stored.data, /Local edit/);
});
