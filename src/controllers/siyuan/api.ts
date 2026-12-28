/**
 * Copyright (c) 2023 frostime. All rights reserved.
 * https://github.com/frostime/sy-plugin-template-vite
 */
import {fetchSyncPost, type IWebSocketData} from "siyuan";
import type {
    IResdoOperations, IResGetBlockKramdown, IResGetChildBlock, IResGetNotebookConf,
    IResGetTemplates, IReslsNotebooks, IResReadDir
} from "@/types/siyuan/api";
import {PLUGIN_NAME} from "@/constants";
import {tr} from "@/i18n";

function checked(url: string, response: IWebSocketData & {truncated?: boolean}) {
    if (response?.code !== 0) {
        const reason = response?.msg || tr("请求失败", "Request failed");
        throw new Error("SiYuan " + url + " (" + (response?.code ?? "?") + ") " + reason);
    }
    if (response.truncated) {
        throw new Error(tr("思源查询结果被截断，请重试", "SiYuan returned a truncated result. Retry the sync."));
    }
    return response.data;
}

export async function request(url: string, data: object | string) {
    return checked(url, await fetchSyncPost(url, data));
}

export function lsNotebooks(): Promise<IReslsNotebooks> {
    return request("/api/notebook/lsNotebooks", {});
}

export function getNotebookConf(notebook: NotebookId): Promise<IResGetNotebookConf> {
    return request("/api/notebook/getNotebookConf", {notebook});
}

export function createDocWithMd(notebook: NotebookId, path: string, markdown: string): Promise<DocumentId> {
    return request("/api/filetree/createDocWithMd", {notebook, path, markdown});
}

export function renameDoc(notebook: NotebookId, path: string, title: string) {
    return request("/api/filetree/renameDoc", {notebook, path, title});
}

export function getIDsByHPath(notebook: NotebookId, path: string): Promise<DocumentId[]> {
    return request("/api/filetree/getIDsByHPath", {notebook, path});
}

type DataType = "markdown" | "dom";

export function insertBlock(dataType: DataType, data: string, nextID: BlockId): Promise<IResdoOperations[]> {
    return request("/api/block/insertBlock", {dataType, data, nextID});
}

export function prependBlock(dataType: DataType, data: string, parentID: BlockId): Promise<IResdoOperations[]> {
    return request("/api/block/prependBlock", {dataType, data, parentID});
}

export function appendBlock(dataType: DataType, data: string, parentID: BlockId): Promise<IResdoOperations[]> {
    return request("/api/block/appendBlock", {dataType, data, parentID});
}

export function updateBlock(dataType: DataType, data: string, id: BlockId): Promise<IResdoOperations[]> {
    return request("/api/block/updateBlock", {dataType, data, id});
}

export function getBlockKramdown(id: BlockId): Promise<IResGetBlockKramdown> {
    return request("/api/block/getBlockKramdown", {id});
}

export function getChildBlocks(id: BlockId): Promise<IResGetChildBlock[]> {
    return request("/api/block/getChildBlocks", {id});
}

export function setBlockAttrs(id: BlockId, attrs: Record<string, string>) {
    return request("/api/attr/setBlockAttrs", {id, attrs});
}

export function getBlockAttrs(id: BlockId): Promise<Record<string, string>> {
    return request("/api/attr/getBlockAttrs", {id});
}

export async function sql(stmt: string): Promise<Block[]> {
    const rows = await request("/api/query/sql", {stmt});
    if (!Array.isArray(rows)) throw new Error(tr("思源查询结果无效", "Invalid SiYuan query result"));
    return rows;
}

export function render(id: DocumentId, path: string): Promise<IResGetTemplates> {
    return request("/api/template/render", {id, path});
}

export function renderSprig(template: string): Promise<string> {
    return request("/api/template/renderSprig", {template});
}

export function putFile(path: string, isDir: boolean, file: Blob) {
    // Copyright (c) 2023, terwer.
    // https://github.com/terwer/siyuan-plugin-importer/blob/v1.4.1/src/api/kernel-api.ts
    const form = new FormData();
    form.append("path", path);
    form.append("isDir", isDir.toString());
    form.append("modTime", Date.now().toString());
    form.append("file", file);
    return request("/api/file/putFile", form);
}

export async function readDirIfExists(path: string): Promise<IResReadDir[]> {
    const url = "/api/file/readDir";
    const response = await fetchSyncPost(url, {path});
    if (response?.code === 404) return [];
    const entries = checked(url, response);
    if (!Array.isArray(entries)) throw new Error(tr("无法读取附件目录", "Invalid asset directory listing"));
    return entries;
}

export function pushMsg(msg: string, timeout = 7000) {
    return request("/api/notification/pushMsg", {msg: PLUGIN_NAME + " · " + msg, timeout});
}

export function pushErrMsg(msg: string, timeout = 7000) {
    return request("/api/notification/pushErrMsg", {msg: PLUGIN_NAME + " · " + msg, timeout});
}
