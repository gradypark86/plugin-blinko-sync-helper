import {DownloadResourceByPath} from "@/controllers/blinko/api";
import {putFile, readDirIfExists} from "@/controllers/siyuan/api";
import {tr} from "@/i18n";
import type {IBlinkoAttachment} from "@/types/blinko";
import type {IConfig} from "@/types/config/default";
import {digest} from "@/utils/digest";

export function validateAssetPath(path: string) {
    const parts = path.split("/");
    if (parts[0] !== "assets" || parts.some(part =>
        !part || /[\\:*?"<>|\x00-\x1f]|[ .]$/.test(part)
    )) {
        throw new Error(tr("附件目录必须位于 assets 下", "Use an attachment directory under assets"));
    }
}

export function blinkoUrl(value: string, host: string): URL | undefined {
    try {
        const base = new URL(host.trim().replace(/\/+$/, "") + "/");
        const url = new URL(value, base);
        if (url.origin !== base.origin || url.username || url.password) return;
        if (url.pathname.startsWith(base.pathname)) {
            url.pathname = url.pathname.slice(base.pathname.length - 1);
        }
        return url;
    } catch {
        return;
    }
}

function validSignature(type: string, bytes: Uint8Array): boolean {
    const header = String.fromCharCode(...bytes.subarray(0, 12));
    switch (type) {
        case "image/png": return header.startsWith("\x89PNG\r\n\x1a\n");
        case "image/jpeg": return header.startsWith("\xff\xd8\xff");
        case "image/gif": return /^GIF8[79]a/.test(header);
        case "image/webp": return header.startsWith("RIFF") && header.endsWith("WEBP");
        default: return true;
    }
}

function validateFile(file: IBlinkoAttachment, bytes: Uint8Array, type: string) {
    const expected = file.type?.split(";")[0].trim().toLowerCase();
    const size = Number(file.size);
    const mime = type.split(";")[0].trim().toLowerCase();
    const effective = !expected || expected === "application/octet-stream" ? mime : expected;
    const media = effective.match(/^(image|audio|video)\//)?.[0];
    const mismatch = media && mime && mime !== "application/octet-stream" && !mime.startsWith(media);
    const errorPage = (mime === "text/html" || mime === "application/json") && mime !== expected;
    const prefix = new TextDecoder().decode(bytes.subarray(0, 128)).trimStart();
    const htmlInsteadOfMedia = media && /^(?:<!doctype html|<html|[{\[]\s*")/i.test(prefix);
    if ((!bytes.length && media) || (size > 0 && size !== bytes.length) || mismatch || errorPage ||
        htmlInsteadOfMedia || !validSignature(effective, bytes)) {
        throw new Error(tr("Blinko 附件内容或长度异常", "Unexpected Blinko attachment type or size") + " #" + file.id);
    }
    return effective;
}

export interface Attachment {
    file: IBlinkoAttachment;
    path: string;
    extension: string;
}

export class Attachments {
    private readonly saved = new Map<string, Attachment>();
    private readonly directory: string;
    private existingFiles?: Map<string, boolean>;

    constructor(private readonly config: IConfig, source: string) {
        this.directory = config.base.resourceSavePath + "/" + source;
        validateAssetPath(this.directory);
    }

    async save(files: IBlinkoAttachment[], signal?: AbortSignal) {
        const local = new Map<string, Attachment>();
        for (const file of files) {
            signal?.throwIfAborted();
            const url = blinkoUrl(file.path, this.config.base.host);
            if (!url || !/^\/api\/(?:s3)?file\/.+/.test(url.pathname) || !Number.isSafeInteger(file.id) || file.id < 1) {
                throw new Error(tr("Blinko 附件地址或编号无效", "Invalid Blinko attachment URL or ID"));
            }
            url.searchParams.delete("thumbnail");
            const key = JSON.stringify([url.pathname, url.search, file.id, file.updatedAt, file.size, file.name, file.type]);
            let asset = this.saved.get(key);
            if (!asset) {
                asset = await this.download(file, url, signal);
                this.saved.set(key, asset);
            }
            local.set(url.pathname, asset);
        }
        return local;
    }

    private async download(file: IBlinkoAttachment, url: URL, signal?: AbortSignal): Promise<Attachment> {
        const blob = await DownloadResourceByPath(url.pathname + url.search, this.config, signal);
        signal?.throwIfAborted();
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const type = validateFile(file, bytes, blob.type);
        const suffix = /\.([a-z0-9]{1,16})$/i;
        const extension = (file.name?.match(suffix) || url.pathname.match(suffix))?.[1].toLowerCase() || "bin";
        // A failed retry must not modify the bytes behind an existing link.
        const name = file.id + "_" + digest(bytes).slice(0, 24) + "." + extension;
        const path = this.directory + "/" + name;
        signal?.throwIfAborted();
        if (!this.existingFiles) {
            const entries = await readDirIfExists("data/" + this.directory);
            this.existingFiles = new Map(entries.map(entry => [entry.name, !entry.isDir && !entry.isSymlink]));
        }
        const regular = this.existingFiles.get(name);
        if (regular === false) {
            throw new Error(tr("附件路径已被目录或符号链接占用", "Asset path is a directory or symbolic link") + " #" + file.id);
        }
        if (!regular) {
            signal?.throwIfAborted();
            await putFile("data/" + path, false, blob);
            this.existingFiles.set(name, true);
        }
        const href = path.split("/").map(encodeURIComponent).join("/")
            .replace(/'/g, "%27").replace(/\(/g, "%28").replace(/\)/g, "%29");
        return {file: {...file, type}, path: href, extension};
    }
}

export function attachmentMarkdown(asset: Attachment, config: IConfig, alt?: string) {
    const {file, path, extension} = asset;
    const name = (alt || file.name || String(file.id)).replace(/[\r\n]/g, " ").replace(/[\\[\]]/g, "\\$&");
    if (file.type?.startsWith("image/")) return "![" + name + "](" + path + ")";
    if (file.type?.startsWith("video/") && config.advanced.isHandleVideo) {
        const formats = config.advanced.videoFormats.split(/[;；]/).map(s => s.trim().toLowerCase().replace(/^\./, ""));
        if (formats.includes(extension)) {
            const label = alt?.replace(/&/g, "&amp;").replace(/"/g, "&quot;")
                .replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/[\r\n]/g, " ");
            const title = label ? ' title="' + label + '"' : "";
            return '<video controls src="' + path + '" data-src="' + path + '"' + title + "></video>";
        }
    }
    return "[" + name + "](" + path + ")";
}
