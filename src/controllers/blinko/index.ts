import moment from "moment";
import {getAccountId, listNotes} from "./api";
import {getInlineTags} from "@/controllers/plugin/blinko/markdown";
import {tagFilterKey} from "@/constants/components/select";
import {tr} from "@/i18n";
import type {IBlinkoNote} from "@/types/blinko";
import type {IConfig, IFilter} from "@/types/config/default";
import {digest} from "@/utils/digest";
import {serverUrl} from "@/utils/requests";

export const timeFormat = "YYYY-MM-DD HH:mm:ss";

export function parseTime(value: string) {
    return moment(value, [timeFormat, "YYYY/MM/DD HH:mm:ss"], true);
}

function normalizeTag(value: string) {
    return value.trim().replace(/^#|#$/g, "");
}

function tagOptions(filter: IFilter) {
    return new Set(filter.tagList.split(/[;；]/).map(normalizeTag).filter(Boolean));
}

function accepts(note: IBlinkoNote, mode: tagFilterKey, selected: Set<string>) {
    if (mode === tagFilterKey.all) return true;
    const tags = new Set<string>();
    for (const {tag} of note.tags || []) {
        if (tag?.name) tags.add(normalizeTag(tag.name));
        if (tag?.metadata?.path) tags.add(normalizeTag(tag.metadata.path));
    }
    if (!tags.size || Array.from(selected).some(name => name.includes("/"))) {
        for (const name of getInlineTags(note.content)) tags.add(name);
    }
    const noTags = tags.size === 0;
    const match = Array.from(tags).some(name => selected.has(name));
    switch (mode) {
        case tagFilterKey.syncNoTag: return noTags;
        case tagFilterKey.notSyncNoTag: return !noTags;
        case tagFilterKey.syncSpecTag: return match;
        case tagFilterKey.notSyncSpecTag: return !match;
        case tagFilterKey.syncSpecTagAndNoTag: return match || noTags;
        case tagFilterKey.notSyncSpecTagAndNoTag: return !match && !noTags;
        default: throw new Error(tr("标签过滤模式无效", "Invalid tag filter mode"));
    }
}

function noteRevision(note: IBlinkoNote) {
    // A second edit can have the same timestamp. Exclude volatile fields such as view counts.
    return digest(JSON.stringify([
        note.updatedAt, note.createdAt, note.content, note.tags?.map(t => [t.tag?.name, t.tag?.metadata?.path]),
        note.attachments?.map(a => [a.id, a.name, a.path, a.size, a.type, a.updatedAt]),
        note.references?.map(r => r.toNoteId)
    ])).slice(0, 32);
}

function validateNote(note: IBlinkoNote) {
    if (!Number.isSafeInteger(note?.id) || note.id < 1 || typeof note.content !== "string" ||
        !note.updatedAt || !note.createdAt || !Number.isFinite(Date.parse(String(note.updatedAt))) ||
        !Number.isFinite(Date.parse(String(note.createdAt)))) {
        throw new Error(tr("Blinko 笔记或时间格式错误", "Invalid Blinko note or timestamp"));
    }
}

// The API orders pinned notes and manual sort keys before timestamps. A mixed page
// is not an end marker, and an edit during pagination may shift a note to an earlier page.
export async function collectNotes(config: IConfig, signal: AbortSignal, checkOnly = false) {
    const {base, filter} = config;
    const accountId = await getAccountId(config, signal);
    const source = digest(JSON.stringify([serverUrl(base.host), accountId])).slice(0, 32);
    const selected = tagOptions(filter);
    const scope = digest(JSON.stringify([
        source, base.notebook, base.syncPlan, base.docPath, base.dailyNoteHeading,
        filter.tagFilterMode, [...selected].sort(), base.resourceSavePath, config.advanced
    ]));
    const progress = filter.syncProgress?.recordedAt === filter.lastSyncTime
        ? filter.syncProgress : undefined;
    const saved = filter.syncScope === scope ? progress : undefined;
    const since = progress?.since || filter.lastSyncTime;
    const start = parseTime(since);
    if (!start.isValid()) throw new Error(tr("同步时间无效", "Invalid sync time"));

    // Keep the user's original lower bound. Per-ID revisions also catch records that
    // arrive late, are skipped by a shifting offset, or have an inaccurate server clock.
    const revisions = {...saved?.revisions};
    const pendingReferences = {...saved?.pendingReferences};
    const waiting = new Map<number, IBlinkoNote>();
    const pending = new Map<number, IBlinkoNote>();
    const seen = new Map<number, number>();
    const size = 100;
    for (let page = 1; ; page++) {
        if (signal.aborted) throw new Error("Cancelled");
        const rows = await listNotes(config, page, size, signal);
        const previousSize = seen.size;
        for (const note of rows) {
            validateNote(note);
            const time = Date.parse(String(note.updatedAt));
            if (seen.get(note.id) > time) continue;
            seen.set(note.id, time);
            pending.delete(note.id);
            waiting.delete(note.id);
            if (time < start.valueOf() || note.isArchived || note.isRecycle ||
                !accepts(note, filter.tagFilterMode, selected)) continue;
            if (saved?.revisions?.[note.id] === noteRevision(note)) {
                if (pendingReferences[note.id]?.length) waiting.set(note.id, note);
                continue;
            }
            pending.set(note.id, note);
        }
        if (checkOnly && pending.size) break;
        if (rows.length < size) break;
        if (seen.size === previousSize) {
            throw new Error(tr("Blinko 重复返回同一页，请重试", "Blinko repeated a full page. Retry the sync."));
        }
    }
    // An unchanged source needs a second pass when a formerly missing target arrives.
    for (const note of waiting.values()) {
        if (pendingReferences[note.id].some(id => pending.has(Number(id)))) pending.set(note.id, note);
    }
    for (const note of pending.values()) {
        revisions[note.id] = noteRevision(note);
        delete pendingReferences[note.id];
    }
    return {notes: [...pending.values()], source, scope, since, revisions, pendingReferences};
}
