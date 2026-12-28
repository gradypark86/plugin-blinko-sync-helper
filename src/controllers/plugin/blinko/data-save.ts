import {syncPlanKey} from "@/constants/components/select";
import {SyncDestination} from "@/controllers/siyuan";
import {
    appendBlock, createDocWithMd, getBlockAttrs, getBlockKramdown, getChildBlocks,
    renameDoc, setBlockAttrs, updateBlock
} from "@/controllers/siyuan/api";
import {tr} from "@/i18n";
import type {IConfig} from "@/types/config/default";
import type {SyncNote} from "@/types/plugin";
import {digest} from "@/utils/digest";
import {resolveRelations} from "./data-handle";
import {escapeStructuralMarkers, normalizeSnapshot} from "./markdown";
import {
    confirmLegacy, confirmSync, destinationKey, ID, UID, SOURCE, DEST, REVISION, SNAPSHOT, TITLE, ROOT, MIGRATED_FROM,
    readMappings, type LegacyTarget, type Mapping
} from "./mappings";

function documentTitle(note: SyncNote) {
    const clean = note.title.replace(/[\\/\r\n]/g, "／").trim();
    return (clean || "Blinko") + " · " + note.id;
}

function storedBody(note: SyncNote, ids: Map<string, string>) {
    // Treat SiYuan structural markers in imported text as literal text. Only the
    // enclosing block and its own attributes belong to this sync operation.
    return escapeStructuralMarkers(resolveRelations(note, ids).replace(/\r\n?/g, "\n"));
}

function managedMarkdown(note: SyncNote, body: string, attrs: Record<string, string>, standalone: boolean) {
    const ial = "{: " + Object.entries(attrs).map(([name, value]) => name + '="' + value + '"').join(" ") + "}";
    if (standalone) return "{{{row\n\n" + (body || "\u200b") + "\n\n}}}\n" + ial;
    const title = note.title.replace(/[\r\n]/g, " ").trim() || "Blinko " + note.id;
    return "- " + ial + title + (body ? "\n\n  " + body.replace(/\n/g, "\n  ") : "");
}

async function snapshot(id: string) {
    const {kramdown} = await getBlockKramdown(id);
    return digest(normalizeSnapshot(kramdown));
}

// If the kernel rejected the snapshot write, remember the exact post-import
// content. A later retry must not adopt intervening local edits as its baseline.
const interrupted = new Map<string, {revision: string, checksum: string}>();

async function saveSnapshot(id: string, revision: string, checksum: string, pageId?: string) {
    const attrs = {[SNAPSHOT]: checksum};
    if (pageId) attrs[ROOT] = pageId;
    interrupted.set(id, {revision, checksum});
    await setBlockAttrs(id, attrs);
    interrupted.delete(id);
}

function conflict(id: string) {
    return new Error(tr("同步块有本地修改或归属冲突，请核对 Blinko 编号 ", "Local changes or conflicting ownership in Blinko note ") + id);
}

async function verifyOldContainer(container: string, noteId: string) {
    const attrs = await getBlockAttrs(container);
    if ((attrs[ID] || attrs[UID]) !== noteId || (attrs[UID] && attrs[UID] !== noteId) ||
        attrs[SOURCE] || attrs[DEST] || attrs["custom-memo-id"] || attrs["custom-memo-uid"]) {
        throw conflict(noteId);
    }
}

export class DataSaveBlinko {
    private readonly ids = new Map<string, string>();
    private readonly pages: SyncDestination;
    private readonly dest: string;
    private readonly standalone: boolean;

    private constructor(private readonly config: IConfig, private readonly source: string, private readonly signal?: AbortSignal) {
        this.pages = new SyncDestination(config);
        this.dest = destinationKey(config);
        this.standalone = config.base.syncPlan === syncPlanKey.singleDoc;
    }

    static async run(items: SyncNote[], config: IConfig, source: string, signal?: AbortSignal) {
        const writer = new DataSaveBlinko(config, source, signal);
        return writer.save(items);
    }

    private async save(items: SyncNote[]) {
        const incoming = new Set(items.map(note => note.id));
        const requested = new Set(items.flatMap(note => [note.id, ...note.references, ...note.embeds]));
        const {current, legacy, cleanup} = await readMappings(this.config, this.source, requested);
        this.signal?.throwIfAborted();
        const migrated = await confirmLegacy(legacy, incoming, this.signal);
        for (const [id, row] of current) this.ids.set(id, row.id);

        const ordered = [...items].sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt) || Number(a.id) - Number(b.id));
        const unresolved: SyncNote[] = [];
        for (const note of ordered) {
            this.signal?.throwIfAborted();
            const existing = current.get(note.id);
            const old = migrated.get(note.id);
            const container = cleanup.get(note.id);
            if (container) {
                await verifyOldContainer(container, note.id);
                await setBlockAttrs(container, {[ID]: "", [UID]: ""});
            }
            const body = storedBody(note, this.ids);
            const blockId = await this.write(note, body, existing?.id, old, existing?.root_id);
            this.ids.set(note.id, blockId);
            if (existing && this.standalone) await this.refreshTitle(existing, note);
            if (note.inlineRelations?.some(link => incoming.has(link.id) && !this.ids.has(link.id))) {
                unresolved.push(note);
            }
        }
        // Forward references and cycles are resolvable after all new items have IDs.
        for (const note of unresolved) {
            this.signal?.throwIfAborted();
            await this.write(note, storedBody(note, this.ids), this.ids.get(note.id));
        }
        const missing: Record<string, string[]> = {};
        for (const note of items) {
            const targets = new Set([...note.references, ...note.embeds]);
            const absent = [...targets].filter(id => id !== note.id && !this.ids.has(id));
            if (absent.length) missing[note.id] = absent;
        }
        return missing;
    }

    private async createDocument(note: SyncNote, markdown: string) {
        const {notebook, docPath} = this.config.base;
        const pageId = await createDocWithMd(notebook, docPath + "/" + documentTitle(note), markdown);
        if (!pageId) throw new Error(tr("创建文档失败", "Could not create document"));
        const children = await getChildBlocks(pageId);
        if (children?.length !== 1 || children[0].type !== "s") throw conflict(note.id);
        return {pageId, id: children[0].id};
    }

    private async refreshTitle(row: Mapping, note: SyncNote) {
        const currentTitle = row.hpath.slice(row.hpath.lastIndexOf("/") + 1);
        const title = documentTitle(note);
        const attrs = await getBlockAttrs(row.id);
        // Respect manual renames. Only update a title previously generated by us.
        if (!attrs[TITLE] || attrs[TITLE] === digest(title)) return;
        if (currentTitle !== title) {
            if (digest(currentTitle) !== attrs[TITLE]) return;
            await renameDoc(this.config.base.notebook, row.path, title);
        }
        await setBlockAttrs(row.id, {[TITLE]: digest(title)});
    }

    private async recoverSnapshot(id: string, noteId: string, revision: string, pageId?: string) {
        const checksum = await snapshot(id);
        const pending = interrupted.get(id);
        if (pending) {
            if (pending.revision !== revision || pending.checksum !== checksum) throw conflict(noteId);
        } else {
            // A crash before the post-write read left no verifiable snapshot.
            const accepted = await confirmSync(tr("核对中断的同步", "Verify interrupted sync"),
                tr("上次同步中断，请核对以下块。确认会将其当前内容作为同步基准，后续远端更新可替换块内内容。",
                   "An interrupted sync left this block without a snapshot. Confirm only if later updates may replace its current contents.") +
                ' <a href="siyuan://blocks/' + encodeURIComponent(id) + '">Blinko ' + noteId + '</a>', this.signal);
            if (!accepted || await snapshot(id) !== checksum) throw conflict(noteId);
        }
        await saveSnapshot(id, revision, checksum, pageId);
        return checksum;
    }

    private async write(note: SyncNote, body: string, existingId?: string, legacy?: LegacyTarget, pageId?: string) {
        const attrs = {
            [ID]: note.id, [UID]: note.id, [SOURCE]: this.source, [DEST]: this.dest,
            [REVISION]: digest(JSON.stringify([note.title, body]))
        };
        if (this.standalone && !legacy) attrs[TITLE] = digest(documentTitle(note));
        const block = existingId || legacy?.id;
        let id: string;
        if (existingId) {
            const stored = await getBlockAttrs(existingId);
            if (stored[ID] !== note.id || stored[UID] !== note.id || (pageId && stored[ROOT] && stored[ROOT] !== pageId) ||
                stored[SOURCE] !== this.source || stored[DEST] !== this.dest) {
                throw conflict(note.id);
            }
            pageId ??= stored[ROOT];
            const recorded = stored[SNAPSHOT] || await this.recoverSnapshot(existingId, note.id, stored[REVISION], pageId);
            if (stored[REVISION] === attrs[REVISION]) return existingId;
            if (recorded !== await snapshot(existingId)) throw conflict(note.id);
            if (stored[TITLE]) attrs[TITLE] = stored[TITLE];
            else delete attrs[TITLE];
        }

        pageId ??= legacy?.root_id;
        const oldContainer = legacy?.type === "d" ? legacy.id : legacy?.containerId;
        if (oldContainer) {
            await verifyOldContainer(oldContainer, note.id);
            attrs[MIGRATED_FROM] = oldContainer;
        }
        const markdown = managedMarkdown(note, body, attrs, this.standalone);
        this.signal?.throwIfAborted();
        if (legacy?.type === "d") {
            // Old standalone documents have no boundary between imported text and local annotations.
            const result = await appendBlock("markdown", markdown, legacy.id);
            id = result?.[0]?.doOperations?.[0]?.id;
        } else if (block) {
            const result = await updateBlock("markdown", markdown, block);
            if (result?.[0]?.doOperations?.[0]?.id !== block) throw conflict(note.id);
            id = block;
        } else if (this.standalone) {
            ({id, pageId} = await this.createDocument(note, markdown));
        } else {
            pageId = await this.pages.getPage(note.updatedAt);
            id = await this.pages.insertItem(pageId, markdown);
        }
        if (!id) throw conflict(note.id);
        const stored = await getBlockAttrs(id);
        if (stored[ID] !== note.id || stored[UID] !== note.id || stored[SOURCE] !== this.source ||
            stored[DEST] !== this.dest || stored[REVISION] !== attrs[REVISION]) {
            throw conflict(note.id);
        }
        await saveSnapshot(id, attrs[REVISION], await snapshot(id), pageId);
        if (oldContainer) await setBlockAttrs(oldContainer, {[ID]: "", [UID]: ""});
        return id;
    }
}
