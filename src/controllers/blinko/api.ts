import type {IConfig} from "@/types/config/default";
import type {IBlinkoNote} from "@/types/blinko";
import {blinkoRequest} from "@/utils/requests";
import {tr} from "@/i18n";

export async function getAccountId(config: IConfig, signal?: AbortSignal): Promise<number> {
    const user = await blinkoRequest(config, "/api/v1/user/detail", res => res.json(), undefined, signal);
    if (!Number.isSafeInteger(user?.id) || user.id < 1) {
        throw new Error(tr("无法确认 Blinko 账号", "Unable to identify the Blinko account"));
    }
    return user.id;
}

export async function listNotes(config: IConfig, page: number, size: number, signal?: AbortSignal): Promise<IBlinkoNote[]> {
    const notes = await blinkoRequest(config, "/api/v1/note/list", res => res.json(), {
        page, size, orderBy: "desc", type: -1, isArchived: false, isRecycle: false
    }, signal);
    if (!Array.isArray(notes)) throw new Error(tr("Blinko 笔记列表格式错误", "Invalid Blinko note list"));
    return notes;
}

export async function DownloadResourceByPath(path: string, config: IConfig, signal?: AbortSignal): Promise<Blob> {
    const normalized = new URL(path, "https://blinko.invalid");
    if (!/^\/api\/(?:s3)?file\//.test(path) || !/^\/api\/(?:s3)?file\//.test(normalized.pathname)) {
        throw new Error(tr("无效的 Blinko 附件路径", "Invalid Blinko attachment path"));
    }
    return blinkoRequest(config, path, response => response.blob(), undefined, signal);
}
