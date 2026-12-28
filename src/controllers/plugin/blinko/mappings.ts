import {confirm} from "siyuan";
import {syncPlanKey} from "@/constants/components/select";
import {sqlString} from "@/controllers/siyuan";
import {getBlockAttrs, getChildBlocks, request, sql} from "@/controllers/siyuan/api";
import {tr} from "@/i18n";
import type {IConfig} from "@/types/config/default";
import {digest} from "@/utils/digest";

export const ID = "custom-blinko-id";
export const UID = "custom-blinko-uid";
export const SOURCE = "custom-blinko-source";
export const DEST = "custom-blinko-dest";
export const REVISION = "custom-blinko-revision";
export const SNAPSHOT = "custom-blinko-snapshot";
export const TITLE = "custom-blinko-title";
export const ROOT = "custom-blinko-root";
export const MIGRATED_FROM = "custom-blinko-migrated-from";

export function destinationKey(config: IConfig) {
    const {syncPlan, notebook, docPath, dailyNoteHeading} = config.base;
    return digest(JSON.stringify([notebook, syncPlan, docPath, syncPlan === syncPlanKey.dailyNotes
        ? dailyNoteHeading?.trim() || "" : ""])).slice(0, 32);
}

export type Mapping = Pick<Block, "id" | "type" | "parent_id" | "root_id" | "path" | "hpath" | "ial">;

function attribute(row: Mapping, name: string): string | undefined {
    return row.ial?.match(new RegExp("\\s" + name + '="([^"]+)"'))?.[1];
}

function needsReview(id: string) {
    return new Error(tr("请核对思源中重复或归属不明的 Blinko 块，编号 ", "Check duplicate or ambiguous Blinko blocks for note ") + id);
}

function checkLegacy(row: Mapping, id: string) {
    if (attribute(row, SOURCE) || attribute(row, DEST) ||
        attribute(row, "custom-memo-id") || attribute(row, "custom-memo-uid") ||
        [ID, UID].some(name => attribute(row, name) && attribute(row, name) !== id)) {
        throw needsReview(id);
    }
}

function legacyLocation(row: Mapping, config: IConfig): boolean {
    const {syncPlan, docPath} = config.base;
    if (syncPlan === syncPlanKey.singleDoc) {
        // Old time formats could include slashes, which created additional path segments.
        return row.type === "d" && row.hpath.startsWith(docPath + "/");
    }
    if (row.type === "d") return false;
    if (syncPlan === syncPlanKey.sameDoc) return row.hpath === docPath;
    return !docPath || docPath.includes("{{") || row.hpath === docPath;
}

export async function readMappings(config: IConfig, source: string, requested: Set<string>) {
    const dest = destinationKey(config);
    const current = new Map<string, Mapping>();
    const legacy = new Map<string, Mapping[]>();
    await request("/api/sqlite/flushTransaction", {});
    // The kernel has a configurable default search limit. Keyset pagination
    // avoids both truncation and a full attribute scan per missing note.
    const size = 256;
    let after = "";
    for (;;) {
        const rows: Mapping[] = await sql(
            "SELECT id,type,parent_id,root_id,path,hpath,ial FROM blocks WHERE box=" + sqlString(config.base.notebook) +
            " AND id>" + sqlString(after) + " AND (ial LIKE '% custom-blinko-id=%' OR ial LIKE '% custom-blinko-uid=%')" +
            " ORDER BY id LIMIT " + size
        );
        for (const row of rows) {
            const id = attribute(row, ID) || attribute(row, UID);
            if (!id || !requested.has(id)) continue;
            const origin = attribute(row, SOURCE);
            if (!origin && !attribute(row, DEST) && legacyLocation(row, config)) {
                const matches = legacy.get(id) || [];
                matches.push(row);
                legacy.set(id, matches);
                continue;
            }
            if (origin !== source || attribute(row, DEST) !== dest) continue;
            const expected = config.base.syncPlan === syncPlanKey.singleDoc ? "s" : "i";
            const root = attribute(row, ROOT);
            if (current.has(id) || row.type !== expected || (root && root !== row.root_id) ||
                (attribute(row, UID) && attribute(row, UID) !== id)) {
                throw needsReview(id);
            }
            current.set(id, row);
        }
        if (rows.length < size) break;
        const last = rows[rows.length - 1].id;
        if (!last || last <= after) throw new Error(tr("思源查询分页异常", "Invalid SiYuan pagination"));
        after = last;
    }
    const cleanup = new Map<string, string>();
    for (const [id, row] of current) {
        const old = attribute(row, MIGRATED_FROM);
        // Recover a failure between committing a new mapping and retiring the old one.
        if (old && legacy.get(id)?.some(candidate => candidate.id === old &&
            (old === row.parent_id || old === row.root_id))) cleanup.set(id, old);
        legacy.delete(id);
    }
    return {current, legacy, cleanup};
}

// v0.1.1 stored the first entry on the list itself, and in some versions
// a shared-document edit marked a paragraph. Never replace either subtree.
export type LegacyTarget = Mapping & {containerId?: string};

async function legacyTarget(row: Mapping, id: string): Promise<LegacyTarget> {
    checkLegacy(row, id);
    if (row.type === "i" || row.type === "d") return row;
    if (row.type === "l") {
        const children = await getChildBlocks(row.id);
        // The unmarked item may be last when the old plugin prepended newer notes.
        let target: string | undefined;
        for (const child of children) {
            if (child.type !== "i") throw needsReview(id);
            const attrs = await getBlockAttrs(child.id);
            if (attrs[ID] || attrs[UID]) continue;
            if (target || attrs[SOURCE] || attrs[DEST] || attrs["custom-memo-id"] ||
                attrs["custom-memo-uid"]) throw needsReview(id);
            target = child.id;
        }
        if (!target) throw needsReview(id);
        return {...row, id: target, type: "i", containerId: row.id};
    }
    if (row.type === "p" && row.parent_id) {
        const [parent] = await sql("SELECT type,ial FROM blocks WHERE id=" + sqlString(row.parent_id) + " LIMIT 1");
        if (parent?.type !== "i") throw needsReview(id);
        checkLegacy(parent, id);
        return {...row, id: row.parent_id, type: "i"};
    }
    throw needsReview(id);
}

export async function confirmSync(title: string, content: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    return new Promise<boolean>(resolve => {
        const finish = (accepted: boolean) => {
            signal?.removeEventListener("abort", cancel);
            resolve(accepted);
        };
        const cancel = () => finish(false);
        signal?.addEventListener("abort", cancel, {once: true});
        confirm(title, content, () => finish(true), cancel);
    });
}

export async function confirmLegacy(legacy: Map<string, Mapping[]>, incoming: Set<string>, signal?: AbortSignal) {
    const targets = new Map<string, LegacyTarget>();
    for (const [id, rows] of legacy) {
        signal?.throwIfAborted();
        if (!incoming.has(id)) continue;
        if (rows.length !== 1) throw needsReview(id);
        targets.set(id, await legacyTarget(rows[0], id));
    }
    if (!targets.size) return targets;
    const list = [...targets].map(([id, row]) => {
        const path = row.hpath.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        return '<a href="siyuan://blocks/' + encodeURIComponent(row.id) + '">' + id + " · " + path + "</a>";
    }).join("<br>");
    const accepted = await confirmSync(tr("核对旧版 Blinko 笔记", "Verify legacy Blinko notes"),
        tr("旧版记录缺少服务器和账号标识。请确认以下编号属于当前账号。确认会更新对应的列表项，项内本地修改会被替换。单独文档的旧正文会保留。取消可停止本次同步。",
           "These notes have no server or account ID. Confirm ownership to replace the marked list items, including local edits inside them. Old standalone document content will be retained. Cancel to stop sync.") +
        " (" + targets.size + ')<div style="max-height:30vh;overflow:auto">' + list + "</div>", signal);
    if (!accepted) throw new Error(tr("已取消旧版数据迁移", "Legacy migration cancelled"));
    return targets;
}
