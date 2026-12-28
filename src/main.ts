import moment from "moment";
import {PLUGIN_NAME} from "@/constants";
import {Icons} from "@/constants/assets/icons";
import {checkSyncMemosKey, memosSortKey, syncPlanKey, tagFilterKey} from "@/constants/components/select";
import {lsNotebooks, pushErrMsg, pushMsg} from "@/controllers/siyuan/api";
import {collectNotes, parseTime, timeFormat} from "@/controllers/blinko";
import {getAccountId} from "@/controllers/blinko/api";
import {PluginBlinko} from "@/controllers/plugin/blinko";
import {validateAssetPath} from "@/controllers/plugin/blinko/attachments";
import type PluginBlinkoSyncHelper from "@/index";
import {isMobile, pluginConfigData, topBarElement} from "@/index";
import type {IConfig} from "@/types/config/default";
import {tr} from "@/i18n";
import {serverUrl} from "@/utils/requests";

let active: AbortController | undefined;
let checking: AbortController | undefined;

export function isSyncing() {
    return !!active;
}

export function stopSync() {
    active?.abort();
    checking?.abort();
}

function icon(name: "default" | "waiting" | "downloading" | "completed") {
    if (!topBarElement) return;
    const label = isMobile ? '<span class="b3-menu__label">' + PLUGIN_NAME + '</span>' : "";
    topBarElement.innerHTML = Icons.getIcon()[name].use + label;
}

function message(error: unknown, token = ""): string {
    const response = error as {code?: number, msg?: string};
    const text = typeof response?.msg === "string" ? "SiYuan (" + response.code + ") " + response.msg
        : error instanceof Error ? error.message : String(error);
    const credential = typeof token === "string" ? token.trim() : "";
    const safe = credential ? text.split(credential).join("***") : text;
    return safe.replace(/[<>]/g, "").slice(0, 400);
}

async function notify(text: string, failed = false) {
    try {
        if (failed) await pushErrMsg(text);
        else await pushMsg(text);
    } catch {
        console.warn(PLUGIN_NAME, text);
    }
}

function validateCredentials(config: IConfig) {
    if (!config.base.token?.trim() || !config.base.host?.trim()) {
        throw new Error(tr("请填写服务器地址和 Access Token", "Enter the server URL and access token"));
    }
    serverUrl(config.base.host);
}

async function validate(config: IConfig) {
    validateCredentials(config);
    const {base, advanced, filter} = config;
    if (!base.notebook) throw new Error(tr("请选择同步笔记本", "Select a notebook"));
    if (![syncPlanKey.dailyNotes, syncPlanKey.singleDoc, syncPlanKey.sameDoc].includes(base.syncPlan) ||
        ![memosSortKey.asc, memosSortKey.desc].includes(base.memosSort)) {
        throw new Error(tr("请检查同步方案和排序", "Check the sync plan and sort order"));
    }
    if ((base.syncPlan === syncPlanKey.sameDoc && !base.docPath.trim()) ||
        (base.docPath && (!base.docPath.startsWith("/") || base.docPath.endsWith("/")))) {
        throw new Error(tr("文档路径须以 / 开头且不能以 / 结尾", "Use a document path beginning with / and no trailing slash"));
    }
    validateAssetPath(base.resourceSavePath);
    if (!advanced.formatDataTime?.trim() || /[\r\n]/.test(advanced.formatDataTime) ||
        (advanced.isHandleVideo && !advanced.videoFormats?.trim()) ||
        (advanced.isSuperLabel && (!advanced.labelName?.trim() || /^\/|\/$|[\s#]/.test(advanced.labelName)))) {
        throw new Error(tr("请检查时间格式、视频格式和上级标签", "Check time format, video formats and parent tag"));
    }
    if (!parseTime(filter.lastSyncTime).isValid()) {
        throw new Error(tr("上次同步时间无效，请使用 YYYY-MM-DD HH:mm:ss", "Invalid sync time. Use YYYY-MM-DD HH:mm:ss"));
    }
    if (!Number.isInteger(filter.tagFilterMode) || filter.tagFilterMode < 0 ||
        filter.tagFilterMode > tagFilterKey.notSyncSpecTagAndNoTag ||
        (filter.tagFilterMode >= tagFilterKey.syncSpecTag && !filter.tagList?.replace(/[;；\s#]/g, ""))) {
        throw new Error(tr("请检查标签过滤模式和标签列表", "Check the tag filter and tag list"));
    }
    const {notebooks} = await lsNotebooks();
    if (!notebooks.some(book => book.id === base.notebook && !book.closed)) {
        throw new Error(tr("请选择已打开的笔记本", "Select an open notebook"));
    }
}

export async function checkAccessToken(config: IConfig = pluginConfigData) {
    try {
        validateCredentials(config);
        await getAccountId(config);
        await notify(tr("校验通过", "Token verified"));
    } catch (error) {
        await notify(tr("校验失败，", "Verification failed. ") + message(error, config.base.token), true);
    }
}

export async function checkNew() {
    const config = pluginConfigData;
    if (!config || active || checking || config.base.checkSyncMemos === checkSyncMemosKey.no ||
        !config.base.host || !config.base.token || !config.base.notebook) return;
    const check = checking = new AbortController();
    try {
        await validate(config);
        const result = await collectNotes(config, check.signal, true);
        if (!check.signal.aborted && config === pluginConfigData && !active && result.notes.length) {
            icon("waiting");
            await notify(tr("检查到可同步的新数据", "New Blinko notes are available"));
        }
    } catch (error) {
        if (!check.signal.aborted && config === pluginConfigData) {
            await notify(tr("检查更新失败，", "Update check failed. ") + message(error, config.base.token), true);
        }
    } finally {
        checking = undefined;
    }
}

export async function main(plugin: PluginBlinkoSyncHelper) {
    if (active) {
        await notify(tr("同步中，请稍候", "Sync in progress"));
        return;
    }
    const sync = active = new AbortController();
    checking?.abort();
    const before = topBarElement?.innerHTML;
    try {
        icon("downloading");
        await plugin.waitForSettings();
        if (sync.signal.aborted) return;
        const config: IConfig = JSON.parse(JSON.stringify(pluginConfigData));
        await validate(config);
        const recordedAt = moment().format(timeFormat);
        const batch = await collectNotes(config, sync.signal);
        if (sync.signal.aborted) return;
        if (config.debug.isDebug) console.debug(PLUGIN_NAME, "pending", batch.notes.length);
        if (batch.notes.length) {
            const missing = await PluginBlinko.run(batch.notes, config, batch.source, sync.signal);
            if (sync.signal.aborted) return;
            if (!config.debug.isDebug || config.debug.isAutoUpdateTime) {
                config.filter.lastSyncTime = recordedAt;
                config.filter.syncScope = batch.scope;
                config.filter.syncProgress = {
                    since: batch.since, recordedAt, revisions: batch.revisions,
                    pendingReferences: {...batch.pendingReferences, ...missing}
                };
                await plugin.updateConfig(config);
            }
            await notify(tr("同步完成，笔记数 ", "Synced notes · ") + batch.notes.length);
        } else {
            await notify(tr("暂无新数据", "No new notes"));
        }
        if (!sync.signal.aborted) icon("completed");
    } catch (error) {
        if (sync.signal.aborted) return;
        if (topBarElement && before !== undefined) topBarElement.innerHTML = before;
        await notify(tr("同步失败，", "Sync failed. ") + message(error, pluginConfigData?.base.token), true);
    } finally {
        active = undefined;
    }
}
