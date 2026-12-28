import {Dialog, getFrontend, Plugin, showMessage} from "siyuan";
import "@/index.scss";
import Settings from "@/components/setting.svelte";
import {STORAGE_NAME} from "@/constants";
import {Icons} from "@/constants/assets/icons";
import {DEFAULT_CONFIG} from "@/constants/config/default";
import type {IConfig} from "@/types/config/default";
import {parseTime} from "@/controllers/blinko";
import {lsNotebooks} from "@/controllers/siyuan/api";
import {mergeIgnoreArray} from "@/utils/misc/merge";
import {checkNew, isSyncing, main, stopSync} from "@/main";
import {tr} from "@/i18n";

export let pluginConfigData: IConfig;
export let isMobile: boolean;
export let topBarElement: HTMLElement;

function copyConfig(config: IConfig): IConfig {
    return mergeIgnoreArray<IConfig>(config);
}

// Some hosts return a kernel response, others reject on a storage error.
function checkStorage(result: unknown) {
    if (result && typeof result === "object" && "code" in result && result.code !== 0) throw result;
}

export default class PluginBlinkoSyncHelper extends Plugin {
    private loading?: Promise<void>;
    private pending?: Promise<void>;
    private active = true;
    private dialog?: Dialog;
    private panel?: Settings;

    onload() {
        this.active = true;
        const frontEnd = getFrontend();
        isMobile = frontEnd === "mobile" || frontEnd === "browser-mobile";
        this.addIcons(Icons.getIconsString());
        topBarElement = this.addTopBar({
            icon: Icons.getIcon().default.name,
            title: this.i18n?.sync || tr("同步 Blinko 笔记", "Sync Blinko notes"),
            position: "right",
            callback: () => this.startSync()
        });
    }

    private async loadConfig(): Promise<IConfig> {
        // A quick disable and re-enable may overlap a write already sent to SiYuan.
        if (this.pending) await this.pending.catch(() => {});
        const stored = await this.loadData(STORAGE_NAME);
        const data = typeof stored === "string" && stored ? JSON.parse(stored) : stored;
        checkStorage(data);
        if (data != null && data !== "" && (typeof data !== "object" || Array.isArray(data))) {
            throw new Error("Invalid Blinko configuration");
        }
        const config = mergeIgnoreArray<IConfig>(DEFAULT_CONFIG, data || {});
        for (const section of Object.keys(DEFAULT_CONFIG)) {
            if (!config[section] || typeof config[section] !== "object" || Array.isArray(config[section])) {
                throw new Error("Invalid Blinko configuration");
            }
        }
        return config;
    }

    // Layout, the top bar and the settings dialog can be opened in any order.
    private initialize(): Promise<void> {
        if (!this.active) throw new Error("Plugin unloaded");
        if (!this.loading) {
            const loading = this.loadConfig().then(config => {
                if (this.loading === loading) pluginConfigData = config;
            }).catch(() => {
                if (this.loading !== loading) return;
                this.loading = undefined;
                const message = this.i18n?.loadError || tr("读取 Blinko 配置失败，请重试。", "Could not load Blinko settings. Please try again.");
                showMessage(message, 6000, "error");
                throw new Error(message);
            });
            this.loading = loading;
        }
        return this.loading;
    }

    async waitForSettings(): Promise<void> {
        const loading = this.initialize();
        await loading;
        await this.pending;
        if (this.loading !== loading) throw new Error("Plugin unloaded");
    }

    private async startSync() {
        try {
            await this.waitForSettings();
        } catch {
            return;
        }
        if (this.active) await main(this);
    }

    async onLayoutReady() {
        try {
            await this.waitForSettings();
        } catch {
            return;
        }
        if (this.active && !isSyncing()) await checkNew();
    }

    onunload() {
        this.active = false;
        this.loading = undefined;
        stopSync();
        this.dialog?.destroy();
    }

    async uninstall() {
        this.onunload();
        await this.pending?.catch(() => {});
        try {
            checkStorage(await this.removeData(STORAGE_NAME));
        } catch {
            showMessage(this.i18n?.removeError || tr("删除 Blinko 同步助手配置失败。", "Could not remove Blinko Sync Assistant settings."), 6000, "error");
        }
    }

    // A failed write must neither publish an unsaved config nor block the next edit.
    private commit(snapshot: () => IConfig): Promise<void> {
        const loading = this.initialize();
        const previous = this.pending?.catch(() => {});
        const write = Promise.all([loading, previous]).then(async () => {
            if (this.loading !== loading) throw new Error("Plugin unloaded");
            const next = snapshot();
            checkStorage(await this.saveData(STORAGE_NAME, next));
            if (this.loading === loading) pluginConfigData = next;
        }).finally(() => {
            if (this.pending === write) this.pending = undefined;
        });
        this.pending = write;
        return write;
    }

    public async updateConfig(config: IConfig): Promise<void> {
        const snapshot = copyConfig(config);
        await this.commit(() => snapshot);
        this.panel?.$set({config: copyConfig(snapshot)});
    }

    // Merge only the changed field onto the most recently committed sync progress.
    public async saveSetting<S extends keyof IConfig, K extends keyof IConfig[S]>(
        section: S, key: K, value: IConfig[S][K]
    ): Promise<void> {
        if (isSyncing()) {
            throw new Error(tr("同步中，请稍后再修改设置。", "Wait for the sync to finish before editing settings."));
        }
        const manualTime = section === "filter" && key === "lastSyncTime";
        if (manualTime && !parseTime(String(value)).isValid()) {
            throw new Error(tr("上次同步时间无效，请使用 YYYY-MM-DD HH:mm:ss", "Invalid sync time. Use YYYY-MM-DD HH:mm:ss"));
        }
        try {
            await this.commit(() => {
                const next = copyConfig(pluginConfigData);
                next[section][key] = value;
                if (manualTime) {
                    delete next.filter.syncScope;
                    delete next.filter.syncProgress;
                }
                return next;
            });
        } catch {
            throw new Error(this.i18n?.saveError || tr("保存 Blinko 配置失败，请重试。", "Could not save Blinko settings. Please try again."));
        }
    }

    async openSetting() {
        try {
            await this.waitForSettings();
        } catch {
            return;
        }
        if (!this.active || this.dialog) return;
        const loading = this.loading;
        let notebooks: Notebook[] = [];
        try {
            const response = await lsNotebooks();
            notebooks = response.notebooks.filter(notebook => !notebook.closed);
        } catch {
            if (this.loading === loading) showMessage(tr("无法读取笔记本列表。", "Could not load notebooks."), 6000, "error");
        }
        if (this.loading !== loading || this.dialog) return;
        this.dialog = new Dialog({
            title: this.i18n?.settings || tr("Blinko 同步助手设置", "Blinko Sync Assistant settings"),
            content: '<div class="blinko-sync-settings"></div>',
            width: isMobile ? "100%" : "min(900px, 94vw)",
            height: isMobile ? "90vh" : "min(700px, 88vh)",
            destroyCallback: () => {
                this.panel?.$destroy();
                this.panel = undefined;
                this.dialog = undefined;
            }
        });
        try {
            this.panel = new Settings({
                target: this.dialog.element.querySelector(".blinko-sync-settings"),
                props: {config: copyConfig(pluginConfigData), plugin: this, notebooks}
            });
        } catch {
            this.dialog.destroy();
            showMessage(tr("无法打开 Blinko 设置。", "Could not open Blinko settings."), 6000, "error");
        }
    }
}
