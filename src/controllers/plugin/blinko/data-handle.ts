/*
 * @Author: gradypark86 gradypark@yeah.net
 * @Date: 2025-10-08 18:05
 * @LastEditors: gradypark86 gradypark@yeah.net
 * @LastEditTime: 2025-10-08 18:05
 * @FilePath: \plugin-memos-sync-helper\src\controllers\plugin\blinko\data-handle.ts
 * @Description: 
 */
/*
 * @Author: gradypark86 gradypark@yeah.net
 * @Date: 2025-10-08 18:10
 * @Description: Blinko 数据处理器
 */
import { debugMessage } from "@/utils";
import { pluginConfigData } from "@/index";
import { formatDateTime } from "@/utils/misc/time";
import { IContent } from "@/types/plugin";
import { DataHandleBase } from "@/controllers/plugin/common/handle/DataHandleBase";
import type { IBlinkoNote } from "@/types/blinko";
import moment from "moment";

export class DataHandleBlinko extends DataHandleBase {
    /**
     * 处理单个 Blinko 笔记
     */
    protected async handelMemo(note: IBlinkoNote): Promise<any> {
        debugMessage(pluginConfigData.debug.isDebug, "开始处理 Blinko 笔记", note);

        const noteId: string = note.id.toString();
        const noteUid: string = noteId;
        const createTime: string = this.getCreateTime(note);
        const updateTime: string = this.getUpdateTime(note);
        
        let title: string;
        if (pluginConfigData.advanced.showCreateTime) {
            // 如果创建时间和更新时间不同,显示两个时间
            if (createTime !== updateTime) {
                title = `${createTime} / ${updateTime}`;
            } else {
                // 如果相同,只显示创建时间
                title = `${createTime}`;
            }
        } else {
            // 不显示创建时间,只显示更新时间
            title = `${updateTime}`;
        }

        // 获取内容
        const contents: IContent[] = await this.getContents(note);

        // 创建临时资源数组，用于当前笔记的附件
        const noteResources: any[] = [];

        // 处理附件 - 将附件信息添加到临时资源数组
        this.handleAttachmentsToArray(note, noteResources);

        // 处理资源 - 将临时资源转换为 contents（生成 Markdown）
        if (noteResources.length > 0) {
            this.getResourceContents(contents, noteResources);
            // 将当前笔记的资源合并到实例的资源数组（用于统一下载）
            this.resources = this.resources.concat(noteResources);
        }

        // 处理标签
        this.handleTags(note);

        const result = {
            id: noteId,
            uid: noteUid,
            title: title,
            updateTime: updateTime,
            contents: contents,
            memo: note
        };

        debugMessage(pluginConfigData.debug.isDebug, "处理结果", result);

        return result;
    }

    /**
     * 获取笔记 ID
     */
    protected getMemoId(note: any): string {
        return note.id.toString();
    }

    /**
     * 获取笔记 UID
     */
    protected getMemoUid(note: any): string {
        return note.id.toString();
    }

    /**
     * 获取创建时间
     */
    protected getCreateTime(note: any): string {
        return formatDateTime(note.createdAt);
    }

    /**
     * 获取更新时间
     */
    protected getUpdateTime(note: any): string {
        return formatDateTime(note.updatedAt);
    }

    /**
     * 获取内容
     */
    protected async getContents(note: any): Promise<IContent[]> {
        const contents: IContent[] = [];

        if (note.content) {
            // Blinko 的 content 是 Markdown 格式
            contents.push({
                type: "text",
                content: note.content
            });
        }

        // 调用基类的 handleContent 方法处理标签、双链等
        await this.handleContent(contents);

        return contents;
    }

    /**
     * 处理标签
     */
    private handleTags(note: IBlinkoNote): void {
        if (!note.tags || note.tags.length === 0) {
            return;
        }

        // 可以在这里处理标签，比如添加到 relations 或者其他地方
        // 暂时先记录日志
        debugMessage(
            pluginConfigData.debug.isDebug,
            `笔记 ${note.id} 的标签:`,
            note.tags.map(t => t.tag.name)
        );
    }

    /**
     * 处理附件 - 将附件信息添加到指定的资源数组
     * @param note Blinko 笔记
     * @param resourcesArray 目标资源数组
     */
    private handleAttachmentsToArray(note: IBlinkoNote, resourcesArray: any[]): void {
        if (!note.attachments || note.attachments.length === 0) {
            return;
        }

        debugMessage(
            pluginConfigData.debug.isDebug,
            `笔记 ${note.id} 有 ${note.attachments.length} 个附件`,
            note.attachments
        );

        // 将附件添加到指定的资源数组中
        for (const attachment of note.attachments) {
            // 构建资源对象（参考 Memos 的格式）
            const resource: any = {
                id: attachment.id,
                name: attachment.name,
                filename: attachment.name,
                path: attachment.path,
                type: attachment.type || 'application/octet-stream',
                size: attachment.size,
                noteId: note.id,
                createdAt: attachment.createdAt || note.createdAt
            };

            resourcesArray.push(resource);

            debugMessage(
                pluginConfigData.debug.isDebug,
                `附件添加到资源数组: ${attachment.name}`,
                resource
            );
        }
    }

    /**
     * 处理关系（Blinko 可能没有类似 Memos 的 relations）
     */
    protected handleRelations(note: any): void {
        // Blinko 没有明确的 relations 概念，暂时不处理
    }

    /**
     * 处理资源 - 空实现，因为在 handelMemo 中直接处理
     * 保留此方法以满足基类的抽象方法要求
     */
    protected handleResources(note: any, contents: IContent[]): void {
        // 不需要实现，资源处理在 handelMemo 中完成
    }

    /**
     * 获取资源路径 - 用于生成本地存储路径
     */
    protected getResourcePath(resource: any): string {
        const filename = resource.filename || resource.name;
        const resourceId = resource.id;
        const timestamp = moment(resource.createdAt).unix();
        const ext = filename.includes('.') ? filename.split('.').pop() : 'unknown';
        return `${pluginConfigData.base.resourceSavePath}/${resourceId}_${timestamp}.${ext}`;
    }

    /**
     * 静态方法：运行数据处理
     */
    static async run(data: { new: IBlinkoNote[]; old: IBlinkoNote[] }): Promise<any> {
        const handler = new DataHandleBlinko();

        // 处理新笔记
        await handler.handleMemos(data.new);

        const result = {
            resources: handler.resources,
            relations: handler.relations,
            oldMemos: data.old,
            newMemos: handler.newMemos
        };

        debugMessage(pluginConfigData.debug.isDebug, "Blinko 数据处理结果", result);

        return result;
    }
}
