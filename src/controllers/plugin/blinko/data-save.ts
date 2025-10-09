/*
 * @Author: gradypark86 gradypark@yeah.net
 * @Date: 2025-10-08 19:18
 * @LastEditors: gradypark86 gradypark@yeah.net
 * @LastEditTime: 2025-10-08 19:18
 * @FilePath: \plugin-memos-sync-helper\src\controllers\plugin\blinko\data-save.ts
 * @Description: 
 */
import { DataSaveBase } from "@/controllers/plugin/common/save/DataSaveBase";
import { IBlinkoNote } from "@/types/blinko";
import { debugMessage } from "@/utils";
import { pluginConfigData } from "@/index";
import { CUSTOM_BLINKO_ID, CUSTOM_BLINKO_UID } from "@/constants/plugin";

/**
 * Blinko 数据保存类
 * 使用独立的块属性名称 (custom-blinko-id) 避免与 Memos 的 ID 冲突
 */
export class DataSaveBlinko extends DataSaveBase {
    /**
     * 重写：返回 Blinko 专用的 ID 属性名
     */
    protected get customMemoIdAttr(): string {
        return CUSTOM_BLINKO_ID;
    }

    /**
     * 重写：返回 Blinko 专用的 UID 属性名
     */
    protected get customMemoUidAttr(): string {
        return CUSTOM_BLINKO_UID;
    }

    /**
     * 重写：初始化字典 - Blinko 只查询自己的属性,不查询旧版本的 memo-id
     * 这样可以避免与 Memos 的 ID 冲突
     * @protected
     */
    protected async initDict(): Promise<void> {
        // 只查询 Blinko 专用属性,不查询 memo-id (避免与 Memos 冲突)
        await this.initDictByAttrName(this.customMemoIdAttr, this.memoIdLinkBlockId);
        await this.initDictByAttrName(this.customMemoUidAttr, this.memoUidLinkBlockId);
    }

    /**
     * 获取 Blinko Note ID
     * @param note Blinko 笔记对象
     */
    protected getMemoId(note: any): string {
        // Blinko 笔记使用 id 字段，不是 name 字段
        return note.id ? String(note.id) : "";
    }

    /**
     * 处理 Blinko 的关系（如果需要）
     */
    protected async handleRelations(): Promise<void> {
        debugMessage(pluginConfigData.debug.isDebug, "Blinko 关系处理", this.data.relations);
        
        // Blinko 目前没有明确的关系概念，这里可以留空或根据需要实现
        if (!this.data.relations || this.data.relations.length === 0) {
            debugMessage(pluginConfigData.debug.isDebug, "没有需要处理的关系");
            return;
        }
        
        // TODO: 如果 Blinko 未来支持关系，在这里实现
    }

    /**
     * 静态运行方法
     * @param data 处理后的数据
     */
    static async run(data: any) {
        let ds = new DataSaveBlinko(data);
        await ds.main();
    }
}
