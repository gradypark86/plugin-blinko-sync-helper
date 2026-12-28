import moment from "moment";
import {memosSortKey, syncPlanKey} from "@/constants/components/select";
import {tr} from "@/i18n";
import type {IConfig} from "@/types/config/default";
import type {IResGetChildBlock} from "@/types/siyuan/api";
import {
    appendBlock,
    createDocWithMd,
    getBlockKramdown,
    getChildBlocks,
    getIDsByHPath,
    getNotebookConf,
    insertBlock,
    prependBlock,
    render,
    renderSprig,
    request,
    setBlockAttrs,
    sql
} from "./api";

export function sqlString(value: string): string {
    return "'" + value.replace(/'/g, "''") + "'";
}

function requireId(id: string): string {
    if (typeof id !== "string" || !id.trim()) {
        throw new Error(tr("思源未返回有效的块 ID", "SiYuan returned no block ID"));
    }
    return id;
}

function uniqueDocument(ids: string[], name: string): string | undefined {
    if (!Array.isArray(ids)) {
        throw new Error(tr("思源文档查询结果无效", "Invalid document lookup result"));
    }
    if (ids.length > 1) {
        throw new Error(tr("存在多个同名文档，请指定唯一路径", "Multiple documents match. Specify a unique path") + " — " + name);
    }
    return ids.length ? requireId(ids[0]) : undefined;
}

async function documentAt(notebook: string, path: string): Promise<string | undefined> {
    // A newly opened notebook may need a moment to load its document tree.
    for (let attempt = 0; ; attempt++) {
        try {
            return uniqueDocument(await getIDsByHPath(notebook, path), path);
        } catch (error) {
            if (attempt >= 4 || !String(error).includes("document metadata is not ready")) throw error;
            await new Promise(resolve => setTimeout(resolve, 150 * 2 ** attempt));
        }
    }
}

export class SiYuanApiService {
    static async getDocumentIdByName(name: string, config: IConfig): Promise<string> {
        const title = name.trim();
        if (!title || title.endsWith("/") || /[\r\n\0]/.test(title) || title.split("/").some(part => part === ".." || part === ".")) {
            throw new Error(tr("双链文档名称无效", "Invalid linked document name"));
        }

        const {conf} = await getNotebookConf(config.base.notebook);
        const notebook = conf.refCreateSaveBox || config.base.notebook;
        const folder = conf.refCreateSavePath || "";
        const path = (title.startsWith("/") ? title : "/" + folder + "/" + title).replace(/\/+/g, "/");

        if (!title.includes("/")) {
            const rows = await sql("SELECT id FROM blocks WHERE type='d' AND box=" + sqlString(notebook) +
                " AND content=" + sqlString(title) + " LIMIT 2");
            const existing = uniqueDocument(rows.map(row => row.id), title);
            if (existing) return existing;
        }

        // The document tree sees newly created targets before the SQL index catches up.
        const existing = await documentAt(notebook, path);
        return existing || requireId(await createDocWithMd(notebook, path, ""));
    }
}

function datedPath(template: string, date: string): string {
    // Replace the Sprig function in actions only. Keep literal folder names and date formats intact.
    const toDate = '(toDate "2006-01-02" "' + date + '")';
    return template.replace(/\{\{[\s\S]*?\}\}/g, action =>
        action.replace(/"(?:\\.|[^"\\])*"|[^\s{}|()"]+/g, token => token === "now" ? toDate : token));
}

interface TemplateEntry {
    path: string;
    relativePath?: string;
}

async function templateFile(configuredPath: string): Promise<string> {
    // SiYuan hides system.dataDir in the browser. Its template search returns the renderable path.
    const result = await request("/api/search/searchTemplate", {k: ""});
    const entries: TemplateEntry[] = result.templates ?? result.blocks ?? [];
    const target = configuredPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const found = entries.find(entry => {
        if (entry.relativePath) return entry.relativePath.replace(/^\/+/, "") === target;
        return entry.path.replace(/\\/g, "/").endsWith("/templates/" + target);
    });
    if (!found?.path) {
        throw new Error(tr("未找到日记模板", "Daily note template not found") + " — " + configuredPath);
    }
    return found.path;
}

async function blankDocument(pageId: string): Promise<boolean> {
    const children = await getChildBlocks(pageId);
    if (children.length !== 1 || children[0].type !== "p") return false;
    const {kramdown} = await getBlockKramdown(children[0].id);
    return kramdown.replace(/^\{:[^\n]*\}\s*$/gm, "").replace(/[\s\u200b-\u200d]/g, "") === "";
}

async function headingBoundary(blocks: IResGetChildBlock[], heading: string, descending: boolean): Promise<string | undefined> {
    const parsed = /^(#{1,6})\s+(.+)$/.exec(heading);
    const level = parsed && "h" + parsed[1].length;
    const text = parsed ? parsed[2].trim() : heading;
    const candidates = blocks.filter(block => block.type === "h" && (!level || (block.subType || block.subtype) === level));
    let target = candidates.find(block => block.content === text);

    if (!target && candidates.some(block => block.content === undefined)) {
        // Older kernels omit content from getChildBlocks. Restrict the fallback to these exact headings.
        await request("/api/sqlite/flushTransaction", {});
        const ids = candidates.map(block => sqlString(block.id)).join(",");
        const matches = await sql("SELECT id FROM blocks WHERE id IN (" + ids + ") AND content=" + sqlString(text) + " LIMIT 2");
        target = candidates.find(block => matches.some(row => row.id === block.id));
    }
    if (!target) return undefined;

    const next = blocks.indexOf(target) + 1;
    if (descending) return blocks[next]?.id;
    return blocks.slice(next).find(block => block.type === "h")?.id;
}

/** Per-run destination state. Only page IDs and insertion boundaries are reused across notes. */
export class SyncDestination {
    private readonly pages = new Map<string, string>();
    private readonly before = new Map<string, string | undefined>();
    private notebookConf?: NotebookConf;
    private templatePath?: string;
    private nativeDaily?: boolean;

    constructor(private readonly config: IConfig) {}

    async getPage(updatedAt: string): Promise<string> {
        const {notebook, docPath, syncPlan} = this.config.base;
        if (syncPlan === syncPlanKey.sameDoc) {
            if (!this.pages.has(docPath)) {
                const id = await documentAt(notebook, docPath) || await createDocWithMd(notebook, docPath, "");
                this.pages.set(docPath, requireId(id));
            }
            return this.pages.get(docPath);
        }

        const updated = moment(updatedAt, moment.ISO_8601, true);
        if (!updated.isValid()) {
            throw new Error(tr("笔记更新时间无效", "Invalid note update time"));
        }
        const date = updated.format("YYYY-MM-DD");
        if (!this.pages.has(date)) this.pages.set(date, await this.dailyPage(date));
        return this.pages.get(date);
    }

    private async dailyPage(date: string): Promise<string> {
        const {notebook, docPath, useTemplate} = this.config.base;
        if (!this.notebookConf && (!docPath || useTemplate)) {
            this.notebookConf = (await getNotebookConf(notebook)).conf;
        }
        const template = useTemplate && this.notebookConf.dailyNoteTemplatePath;
        if (template && !docPath) {
            // Older versions silently ignore the date parameter and would create today's journal.
            if (this.nativeDaily === undefined) {
                const version: string = await request("/api/system/version", {});
                const [major, minor] = version.split(".").map(Number);
                this.nativeDaily = major > 3 || (major === 3 && minor >= 9);
            }
            if (this.nativeDaily) {
                const day = await request("/api/filetree/createDailyNote", {notebook, date});
                const id = requireId(day?.id);
                // The kernel may reuse an empty document left behind by an earlier failed render.
                if (await blankDocument(id)) await this.insertTemplate(id, template);
                return id;
            }
        }

        const pattern = docPath || this.notebookConf.dailyNoteSavePath;
        if (!pattern) throw new Error(tr("请设置日记路径", "Set a daily note path"));
        const path = await renderSprig(datedPath(pattern, date));
        if (!path?.trim() || path === "/") throw new Error(tr("日记路径无效", "Invalid daily note path"));
        const existing = await documentAt(notebook, path);
        const applyTemplate = template && (!existing || await blankDocument(existing));
        if (applyTemplate) this.templatePath ??= await templateFile(template);
        const id = existing || requireId(await createDocWithMd(notebook, path, ""));
        if (applyTemplate) await this.insertTemplate(id, template);
        const day = date.replace(/-/g, "");
        await setBlockAttrs(id, {["custom-dailynote-" + day]: day});
        return id;
    }

    private async insertTemplate(id: string, template: string) {
        this.templatePath ??= await templateFile(template);
        const result = await render(id, this.templatePath);
        if (!result?.content) throw new Error(tr("日记模板渲染失败", "Daily note template rendering failed"));
        const inserted = await prependBlock("dom", result.content, id);
        requireId(inserted?.[0]?.doOperations?.[0]?.id);
    }

    async insertItem(pageId: string, markdown: string): Promise<string> {
        const {dailyNoteHeading, memosSort, syncPlan} = this.config.base;
        const descending = memosSort === memosSortKey.desc;
        const daily = syncPlan === syncPlanKey.dailyNotes;
        const heading = daily && dailyNoteHeading?.trim();

        if (heading && !this.before.has(pageId)) {
            const children = await getChildBlocks(pageId);
            this.before.set(pageId, await headingBoundary(children, heading, descending));
        }

        // Place a new list beside the existing blocks, never inside a handwritten list.
        // An unmatched daily heading starts a new batch at the end, in either sort order.
        const next = this.before.get(pageId);
        const write = !daily && descending ? prependBlock : appendBlock;
        const response = next
            ? await insertBlock("markdown", markdown, next)
            : await write("markdown", markdown, pageId);
        const listId = requireId(response?.[0]?.doOperations?.[0]?.id);
        const children = await getChildBlocks(listId);
        if (children?.length !== 1 || children[0].type !== "i") {
            throw new Error(tr("无法确定新建的闪念列表项", "Cannot identify the inserted Blinko list item"));
        }

        // The transaction's ID belongs to the list container. Only the item is safe to update.
        if (descending) this.before.set(pageId, listId);
        return requireId(children[0].id);
    }
}
