/*
 * @Author: gradypark86 gradypark@yeah.net
 * @Date: 2025-10-08 18:03
 * @LastEditors: gradypark86 gradypark@yeah.net
 * @LastEditTime: 2025-10-08 18:03
 * @FilePath: \plugin-memos-sync-helper\src\controllers\plugin\blinko\index.ts
 * @Description: 
 */
/*
 * @Author: gradypark86 gradypark@yeah.net
 * @Date: 2025-10-08 18:00
 * @LastEditors: gradypark86 gradypark@yeah.net
 * @LastEditTime: 2025-10-08 18:00
 * @FilePath: \plugin-memos-sync-helper\src\controllers\plugin\blinko\index.ts
 * @Description: Blinko 插件处理器
 */
import { BlinkoServer } from "@/controllers/blinko";
import { debugMessage, isEmptyValue } from "@/utils";
import { pluginConfigData } from "@/index";
import { DataHandleBlinko } from "@/controllers/plugin/blinko/data-handle";
import { DataSaveBlinko } from "@/controllers/plugin/blinko/data-save";
import { DownloadResourceByPath } from "@/controllers/blinko/api";
import { putFile } from "@/controllers/siyuan/api";
import moment from "moment";

export class PluginBlinko {
    /**
     * 下载 Blinko 资源
     * @param resources - 资源列表
     */
    static async downloadResources(resources: any[]) {
        for (let resource of resources) {
            debugMessage(pluginConfigData.debug.isDebug, "正在下载资源", resource);

            try {
                // 使用 Blinko API 下载资源（会自动添加 Authorization 头）
                let response = await DownloadResourceByPath(resource.path);

                if (isEmptyValue(response)) {
                    debugMessage(pluginConfigData.debug.isDebug, "资源下载失败：响应为空", resource.path);
                    continue;
                }

                let fileBlob = await response.blob();

                // 生成本地存储路径
                const filename = resource.filename || resource.name;
                const resourceId = resource.id;
                const timestamp = moment(resource.createdAt).unix();
                const ext = filename.includes('.') ? filename.split('.').pop() : 'unknown';
                const localPath = `data/${pluginConfigData.base.resourceSavePath}/${resourceId}_${timestamp}.${ext}`;

                // 保存到思源本地
                await putFile(localPath, false, fileBlob);

                debugMessage(
                    pluginConfigData.debug.isDebug,
                    `资源下载成功: ${filename} -> ${localPath}`
                );
            } catch (error) {
                debugMessage(
                    pluginConfigData.debug.isDebug,
                    `资源下载失败: ${resource.name}`,
                    error
                );
            }
        }
    }

    /**
     * 运行 Blinko 同步流程
     */
    static async run() {
        // 数据拉取
        debugMessage(pluginConfigData.debug.isDebug, "Blinko 数据拉取", "", true);

        const blinkoData = await BlinkoServer.getBlinko();

        debugMessage(pluginConfigData.debug.isDebug, "Blinko 数据拉取完成", blinkoData, true);

        // 数据处理 - 使用 Blinko 专用的数据处理器
        debugMessage(pluginConfigData.debug.isDebug, "Blinko 数据处理", "", true);

        const resHandleData = await DataHandleBlinko.run(blinkoData);

        debugMessage(pluginConfigData.debug.isDebug, "Blinko 数据处理完成", resHandleData, true);

        // Blinko 附件下载
        debugMessage(pluginConfigData.debug.isDebug, "Blinko 附件下载", "", true);

        await this.downloadResources(resHandleData.resources);

        debugMessage(pluginConfigData.debug.isDebug, "Blinko 附件下载完成", "", true);

        // 数据保存 - 使用 Blinko 专用的保存逻辑
        debugMessage(pluginConfigData.debug.isDebug, "Blinko 数据同步到思源", "", true);

        await DataSaveBlinko.run(resHandleData);

        debugMessage(pluginConfigData.debug.isDebug, "Blinko 数据同步完成", "", true);
    }
}
