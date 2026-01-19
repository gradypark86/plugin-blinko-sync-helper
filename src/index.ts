import {Dialog, getFrontend, Plugin} from "siyuan";
import "@/index.scss";
import SettingExample from "@/components/setting.svelte";
import {PLUGIN_NAME, STORAGE_NAME} from "@/constants";
import {Icons} from "@/constants/assets/icons";
import {DEFAULT_CONFIG} from "@/constants/config/default";
import type {IConfig} from "@/types/config/default";
import type {IOption, IOptions} from "@/types/components/item";
import {lsNotebooks} from "@/controllers/siyuan/api";
import {debugMessage} from "@/utils";
import {Logger} from "@/utils/misc/logger";
import {mergeIgnoreArray} from "@/utils/misc/merge";
import {checkNew, main} from "@/main";
import showMessage from 'siyuan';

/**
 * 配置数据
 */
export let pluginConfigData: IConfig;

/**
 * 是否是手机端
 */
export let isMobile: boolean;

/**
 * 顶栏图标
 */
export let topBarElement: HTMLElement;


export default class PluginBlinkoSyncHelper extends Plugin {
    /**
     * 日志
     */
    public readonly logger: InstanceType<typeof Logger>;


    // **************************************** 官方 ****************************************


    constructor(options: any) {
        super(options);
        this.logger = new Logger(this.name);
    }

    /**
     * 思源在初始化的时候会调用该方法。
     */
    async onload() {
        const frontEnd = getFrontend();
        isMobile = frontEnd === "mobile" || frontEnd === "browser-mobile";

        // 批量添加图标
        this.addIcons(Icons.getIconsString());

        // 为插件在顶栏添加一个图标
        topBarElement = this.addTopBar({
            icon: Icons.getIcon().default.name,
            title: PLUGIN_NAME,
            position: "right",
            callback: () => {
                main(this);
            }
        });
    }

    async onLayoutReady() {
        // 读取配置数据
        this.loadData(STORAGE_NAME)
            .then(config => {
                pluginConfigData = mergeIgnoreArray(DEFAULT_CONFIG, config || {}) as IConfig;
            })
            .catch(error => this.logger.error(error))
            .finally(async () => {
                await checkNew();
            });

        // console.log("onLayoutReady");
    }

    /**
     * 当插件被禁用的时候，会调用此方法。
     */
    onunload() {
        console.log(this.i18n.byePlugin);
    }

    /**
     * 当插件被卸载的时候，会调用此方法。
     */
    uninstall() {
        // 卸载插件时删除插件数据
        // Delete plugin data when uninstalling the plugin
        this.removeData(STORAGE_NAME).catch(e => {
            showMessage(`uninstall [${this.name}] remove data [${STORAGE_NAME}] fail: ${e.msg}`);
        });
    }

    /**
     * 打开设置页面
     */
    async openSetting() {
        // 确保配置已加载
        if (!pluginConfigData) {
            pluginConfigData = mergeIgnoreArray(DEFAULT_CONFIG, {}) as IConfig;
        }
        await this.openDIYSetting()
    }


    // **************************************** api ****************************************

    /**
     * 更新插件配置
     * @param config - 配置数据
     */
    public async updateConfig(config?: IConfig): Promise<void> {
        if (config && config !== config) {
            pluginConfigData = config;
        }
        return this.saveData(STORAGE_NAME, pluginConfigData);
    }


    // **************************************** 自定义 ****************************************

    /**
     * 获取笔记本列表，并转换成下拉选项
     * @private
     */
    private async getNotebookOptions() {
        debugMessage(pluginConfigData?.debug?.isDebug, "正在获取笔记本列表，并转换成下拉选项...");

        let notebookOptions: IOptions = [];
        
        try {
            const responseData = await lsNotebooks();
            const notebooks = responseData.notebooks;

            for (const notebook of notebooks) {
                let n: IOption = {
                    key: notebook.id,
                    text: notebook.name
                }
                notebookOptions.push(n);
            }

            debugMessage(pluginConfigData?.debug?.isDebug, "转换结果", notebookOptions);
        } catch (error) {
            this.logger.error("获取笔记本列表失败:", error);
            // 返回空数组而不是 undefined
            notebookOptions = [];
        }
        
        return notebookOptions;
    }

    /**
     * 自定义设置
     */
    private async openDIYSetting() {
        console.log("=== 开始打开设置 ===");
        
        // 确保配置已加载
        if (!pluginConfigData) {
            console.warn("配置尚未加载,使用默认配置");
            this.logger.warn("配置尚未加载,使用默认配置");
            pluginConfigData = mergeIgnoreArray(DEFAULT_CONFIG, {}) as IConfig;
        }
        console.log("配置数据:", pluginConfigData);
        
        // 获取笔记本选项
        console.log("开始获取笔记本选项...");
        const notebookOptions = await this.getNotebookOptions();
        console.log("笔记本选项:", notebookOptions);
        
        console.log("准备创建 Svelte 组件...");
        console.log("Props:", {
            config: pluginConfigData,
            plugin: this,
            notebookOptions: notebookOptions
        });
        
        let panel: any;
        
        let dialog = new Dialog({
            title: PLUGIN_NAME,
            content: `<div id="SettingPanel" style="height: 100%;"></div>`,
            width: "900px",
            height: "700px",
            destroyCallback: (options) => {
                debugMessage(pluginConfigData?.debug?.isDebug, "destroyCallback", options);
                //You'd better destroy the component when the dialog is closed
                if (panel) {
                    panel.$destroy();
                }
            }
        });
        
        try {
            panel = new SettingExample({
                target: dialog.element.querySelector("#SettingPanel"),
                props: {
                    config: pluginConfigData,
                    plugin: this,
                    notebookOptions: notebookOptions
                }
            });
            console.log("Svelte 组件创建成功");
        } catch (error) {
            console.error("创建 Svelte 组件失败:", error);
            throw error;
        }
    }
}
