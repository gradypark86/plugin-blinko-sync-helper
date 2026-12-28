import moment from "moment";
import {SiYuanApiService} from "@/controllers/siyuan";
import {tr} from "@/i18n";
import type {IBlinkoNote} from "@/types/blinko";
import type {IConfig} from "@/types/config/default";
import type {InlineRelation, SyncNote} from "@/types/plugin";
import {attachmentMarkdown, Attachments, blinkoUrl} from "./attachments";
import {markdownTokens} from "./markdown";

function blockRef(id: string, label: string): string {
    const title = label.replace(/[\r\n]/g, " ").replace(/["\\]/g, "\\$&");
    return '((' + id + ' "' + title + '"))';
}

export function resolveRelations(note: SyncNote, ids: ReadonlyMap<string, string>): string {
    // Positions refer to the immutable first-pass text, never to a previous
    // resolution. Missing targets keep their readable Blinko representation.
    let body = "";
    let cursor = 0;
    for (const ref of note.inlineRelations || []) {
        const block = ids.get(ref.id);
        if (!block || ref.id === note.id) continue;
        body += note.body.slice(cursor, ref.start);
        if (ref.embed) {
            const query = '{{select * from blocks where id="' + block + '"}}';
            if (ref.start && note.body[ref.start - 1] !== "\n") body += "\n\n";
            body += query;
            if (ref.end < note.body.length && note.body[ref.end] !== "\n") body += "\n\n";
        } else {
            body += blockRef(block, ref.label || "Blinko " + ref.id);
        }
        cursor = ref.end;
    }
    return body + note.body.slice(cursor);
}

function autoLink(value: string) {
    try {
        new URL(value);
        const text = value.replace(/[\\[\]]/g, "\\$&");
        const href = value.replace(/\\/g, "%5C").replace(/\(/g, "%28").replace(/\)/g, "%29");
        return "[" + text + "](" + href + ")";
    } catch {
        return value;
    }
}

function tagText(name: string, config: IConfig) {
    const prefix = config.advanced.isSuperLabel ? config.advanced.labelName + "/" : "";
    return "#" + (name.startsWith(prefix) ? name : prefix + name) + "#";
}

export class DataHandleBlinko {
    private readonly documents = new Map<string, string>();
    private readonly attachments: Attachments;

    constructor(private readonly config: IConfig, source: string, private readonly signal?: AbortSignal) {
        this.attachments = new Attachments(config, source);
    }

    private async linkDocument(name: string) {
        let id = this.documents.get(name);
        if (!id) {
            this.signal?.throwIfAborted();
            id = await SiYuanApiService.getDocumentIdByName(name, this.config);
            this.documents.set(name, id);
        }
        return blockRef(id, name);
    }

    async convert(note: IBlinkoNote): Promise<SyncNote> {
        const {advanced, base} = this.config;
        const created = moment(note.createdAt);
        const updated = moment(note.updatedAt);
        if (!created.isValid() || !updated.isValid()) {
            throw new Error(tr("Blinko 笔记时间无效", "Invalid Blinko timestamp") + " #" + note.id);
        }
        const createdTitle = created.format(advanced.formatDataTime);
        const updatedTitle = updated.format(advanced.formatDataTime);
        const title = advanced.showCreateTime && createdTitle !== updatedTitle
            ? createdTitle + " / " + updatedTitle : updatedTitle;

        const files = await this.attachments.save(note.attachments || [], this.signal);
        const seenFiles = new Set<string>();
        const tags = new Set<string>();
        const relations: InlineRelation[] = [];
        const source = note.content;
        let body = "";
        let cursor = 0;

        // Record relation positions only after length-changing transformations.
        for (const token of markdownTokens(source)) {
            let {start, end} = token;
            const {kind, value, link, image} = token;
            let replacement: string | undefined;
            let target: string | undefined;
            if (kind === "closeFence") {
                replacement = value;
            } else if (kind === "tag") {
                tags.add(value);
                replacement = tagText(value, this.config);
            } else if (kind === "document" && advanced.isHandleBacklinks) {
                replacement = await this.linkDocument(value);
            } else if (kind === "reference" || kind === "embed") {
                target = value;
            } else if (kind === "destination" || kind === "url") {
                const url = blinkoUrl(value, base.host);
                const file = url && files.get(url.pathname);
                const id = url?.pathname === "/detail" && url.searchParams.get("id");
                if (file) {
                    seenFiles.add(url.pathname);
                    if (image && /^(?:audio|video)\//.test(file.file.type)) {
                        start = image.start;
                        end = image.end;
                        replacement = attachmentMarkdown(file, this.config, image.alt);
                    } else if (kind === "url" || link?.start === start) {
                        replacement = attachmentMarkdown(file, this.config);
                    } else {
                        replacement = file.path;
                    }
                } else if (id && /^\d+$/.test(id) && (kind === "url" || link)) {
                    target = id;
                    if (link) {
                        start = link.start;
                        end = link.end;
                    }
                } else if (kind === "url" && advanced.isHandleHref) {
                    replacement = autoLink(value);
                }
            }
            body += source.slice(cursor, start);
            const position = body.length;
            body += replacement ?? source.slice(start, end);
            if (target) {
                relations.push({id: target, start: position, end: body.length, embed: kind === "embed", label: link?.label});
            }
            cursor = end;
        }
        body += source.slice(cursor);

        const tagParts = new Set([...tags].flatMap(tag => [tag, ...tag.split("/")]));
        const extraTags = new Set<string>();
        for (const {tag} of note.tags || []) {
            const name = tag?.metadata?.path || tag?.name;
            if (name && !tagParts.has(name) && !/[\s#]/.test(name)) extraTags.add(tagText(name, this.config));
        }
        if (extraTags.size) body += (body ? "\n\n" : "") + [...extraTags].join(" ");
        for (const [key, file] of files) {
            if (!seenFiles.has(key)) body += (body ? "\n\n" : "") + attachmentMarkdown(file, this.config);
        }

        // Only outgoing references belong here. SiYuan derives backlinks from them.
        const targets = new Set(relations.filter(ref => !ref.embed).map(ref => ref.id));
        const embeds = new Set(relations.filter(ref => ref.embed).map(ref => ref.id));
        for (const {toNoteId} of note.references || []) {
            const id = String(toNoteId);
            if (!Number.isSafeInteger(toNoteId) || toNoteId < 1 || targets.has(id) || toNoteId === note.id) continue;
            targets.add(id);
            if (embeds.has(id)) continue;
            if (body) body += "\n\n";
            const start = body.length;
            body += "[[notes/" + id + "]]";
            relations.push({id, start, end: body.length, embed: false});
        }
        return {
            id: String(note.id), title, createdAt: created.toISOString(), updatedAt: updated.toISOString(),
            body, inlineRelations: relations,
            references: [...targets],
            embeds: [...embeds]
        };
    }
}
