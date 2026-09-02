import {SiYuanApiService} from "@/controllers/siyuan";
import {
    appendBlock,
    createDocWithMd,
    deleteBlock,
    getChildBlocks,
    prependBlock,
    removeDoc,
    setBlockAttrs,
    updateBlock
} from "@/controllers/siyuan/api";
import {pluginConfigData} from "@/index";
import {debugMessage, isEmptyValue} from "@/utils";
import {contentsType, CUSTOM_MEMO_ID, CUSTOM_MEMO_UID, deleteMode} from "@/constants/plugin";
import {IContent, INewMemo} from "@/types/plugin";
import {IResdoOperations, IResGetChildBlock} from "@/types/siyuan/api";
import {memosSortKey, syncPlanKey} from "@/constants/components/select";
import {DataHandleBase} from "@/controllers/plugin/common/handle/DataHandleBase";


export abstract class DataSaveBase {

    /**
     * 获取自定义 Memo ID 属性名（子类可重写以使用不同的属性名）
     * @protected
     */
    protected get customMemoIdAttr(): string {
        return CUSTOM_MEMO_ID;
    }

    /**
     * 获取自定义 Memo UID 属性名（子类可重写以使用不同的属性名）
     * @protected
     */
    protected get customMemoUidAttr(): string {
        return CUSTOM_MEMO_UID;
    }

    /**
     * MemoId : BlockId
     * @protected
     */
    protected memoIdLinkBlockId: {[memoId: string]: string};

    /**
     * MemoUid : BlockId
     * @protected
     */
    protected memoUidLinkBlockId: {[memosId: string]: string};

    /**
     * BlockId : 嵌入内容（uid）
     * @protected
     */
    protected blockIdLinkEmbeddedContent: {};

    /**
     * 处理后的数据
     * @protected
     */
    protected data: any;

    /**
     * 删除列表
     * @protected
     */
    protected deleteList : any[];

    /**
     * 清理模式
     * @protected
     */
    protected nowDeleteMode: string | number;


    protected constructor(data: any) {
        this.memoIdLinkBlockId = {};
        this.memoUidLinkBlockId = {};
        this.blockIdLinkEmbeddedContent = {};
        this.data = data;
        this.deleteList = [];
        if (pluginConfigData.base.syncPlan === syncPlanKey.singleDoc) {
            this.nowDeleteMode = deleteMode.path;
        } else {
            this.nowDeleteMode = deleteMode.blockId;
        }
    }

    async main() : Promise<void> {
        await this.initData();
        await this.saveData();
        await this.clearData();
    }


    // **************************************** 数据初始化 ****************************************


    /**
     * 初始化数据
     * @protected
     */
    protected async initData(): Promise<void> {
        // 初始化数据
        debugMessage(pluginConfigData.debug.isDebug, "正在初始化数据...");

        await this.initDict();

        debugMessage(pluginConfigData.debug.isDebug, "初始化完成！");

        // 更新删除列表
        debugMessage(pluginConfigData.debug.isDebug, "正在更新删除列表...");

        await this.updateDeleteList();

        debugMessage(pluginConfigData.debug.isDebug, "更新完成！");
    }

    /**
     * 初始化字典
     * @protected
     */
    protected async initDict(): Promise<void> {
        await this.initDictByAttrName(this.customMemoIdAttr, this.memoIdLinkBlockId);
        // 兼容旧版本：同时查询 memo-id
        await this.initDictByAttrName("memo-id", this.memoIdLinkBlockId);
        
        await this.initDictByAttrName(this.customMemoUidAttr, this.memoUidLinkBlockId);
        // 兼容旧版本：同时查询 memo-uid
        await this.initDictByAttrName("memo-uid", this.memoUidLinkBlockId);
    }

    /**
     * 根据属性名称初始化字典
     * @param name
     * @param dict
     * @protected
     */
    protected async initDictByAttrName(name: string, dict: any) {
        let responseData = await SiYuanApiService.getAttrByName(name);
        
        if (!isEmptyValue(responseData) && responseData.length > 0) {
            // 按更新时间排序，最新的在前
            responseData.sort((a, b) => {
                const timeA = a.block_id.split('-')[0];
                const timeB = b.block_id.split('-')[0];
                return timeB.localeCompare(timeA); // 降序
            });
            
            for (let a of responseData) {
                // 只在第一次遇到该 ID 时添加（即保留最新的块）
                if (!dict.hasOwnProperty(a.value)) {
                    dict[a.value] = a.block_id;
                }
            }
        }
    }


    /**
     * 更新删除列表
     * @protected
     */
    protected async updateDeleteList() {
        if (this.nowDeleteMode === deleteMode.blockId) {
            await this.updateDeleteListById();
        } else if (this.nowDeleteMode === deleteMode.path) {
            await this.updateDeleteListByPath();
        }

        debugMessage(pluginConfigData.debug.isDebug, "删除列表", this.deleteList);
    }

    /**
     * 更新删除列表 - ID
     * @protected
     */
    protected async updateDeleteListById() {
        for (let memo of this.data.oldMemos) {
            let memoId = this.getMemoId(memo);
            let blockId = this.memoIdLinkBlockId[memoId];
            if (isEmptyValue(blockId)) {
                debugMessage(pluginConfigData.debug.isDebug, "未找到对应删除数据", memoId);
            } else {
                debugMessage(pluginConfigData.debug.isDebug, "已找到对应删除数据", memoId);
                this.deleteList.push(blockId);
            }
        }
    }


    /**
     * 更新删除列表 - 路径
     * @protected
     */
    protected async updateDeleteListByPath() {
        for (let memo of this.data.oldMemos) {
            let memoId = this.getMemoId(memo);
            let response = await SiYuanApiService.getAttributes(this.customMemoIdAttr, memoId);
            if (isEmptyValue(response) || response.length === 0) {
                debugMessage(pluginConfigData.debug.isDebug, "未找到对应删除数据", memoId);
            } else {
                debugMessage(pluginConfigData.debug.isDebug, "已找到对应删除数据", memoId);
                let path = response[0].path;
                this.deleteList.push(path);
            }
        }
    }

    /**
     * 获取 Memo id
     * @param memo
     * @protected
     */
    protected abstract getMemoId(memo: any) : string;


    // **************************************** 数据保存 ****************************************


    /**
     * 保存数据
     * @protected
     */
    protected async saveData(): Promise<void> {
        // 批量写入
        debugMessage(pluginConfigData.debug.isDebug, "正在批量写入思源...");

        await this.batchSave();

        debugMessage(pluginConfigData.debug.isDebug, "写入完成！");

        // 批量处理引用
        debugMessage(pluginConfigData.debug.isDebug, "正在批量处理引用...");

        await this.handleRelations();

        debugMessage(pluginConfigData.debug.isDebug, "引用处理完成！");

        // 批量处理嵌入内容
        debugMessage(pluginConfigData.debug.isDebug, "正在批量处理嵌入内容...");

        await this.handleEmbeddedContents();

        debugMessage(pluginConfigData.debug.isDebug, "嵌入内容处理完成！");
    }

    /**
     * 批量保存
     */
    protected async batchSave(): Promise<void> {
        if (pluginConfigData.base.syncPlan === syncPlanKey.singleDoc) {
            await this.batchSaveSingleDocument();
        } else if (pluginConfigData.base.syncPlan === syncPlanKey.sameDoc) {
            await this.batchSaveSameDocument();
        } else if (pluginConfigData.base.syncPlan === syncPlanKey.dailyNotes) {
            await this.batchSaveDailyNotes();
        }
    };


    protected async batchSaveSingleDocument() {
        if (pluginConfigData.base.memosSort === memosSortKey.asc) {
            DataHandleBase.sortMemos(this.data.newMemos, true);
        } else if (pluginConfigData.base.memosSort === memosSortKey.desc) {
            DataHandleBase.sortMemos(this.data.newMemos, false);
        }

        for (let newMemo of this.data.newMemos) {
            await this.saveSingleDocument(newMemo);
        }
    }

    /**
     * 保存为单独的文档
     * @param newMemo
     * @protected
     */
    protected async saveSingleDocument(newMemo: any) {
        let notebookId = pluginConfigData.base.notebook;
        let path = `${pluginConfigData.base.docPath}/${newMemo.title}`;
        let contents = newMemo.contents;
        let markdown = contents.length > 0 ? contents[0].content : "";

        // 检查文档是否已存在 - 同时检查 ID 和 UID；若映射丢失，则按全局属性做回退查找，避免同一 Blinko ID 重复创建
        let memoId = newMemo.id;
        let memoUid = newMemo.uid;
        let existingBlockId = await this.findExistingBlockByMemoId(memoId, memoUid);

        debugMessage(pluginConfigData.debug.isDebug, `检查笔记是否存在: memoId=${memoId}, memoUid=${memoUid}`);
        debugMessage(pluginConfigData.debug.isDebug, `从ID查找: ${this.memoIdLinkBlockId[memoId]}`);
        debugMessage(pluginConfigData.debug.isDebug, `从UID查找: ${this.memoUidLinkBlockId[memoUid]}`);
        debugMessage(pluginConfigData.debug.isDebug, `最终结果: existingBlockId=${existingBlockId}`);

        let pageId: string;

        if (!isEmptyValue(existingBlockId)) {
            // 文档已存在，更新内容
            debugMessage(pluginConfigData.debug.isDebug, `文档已存在，更新内容: ${memoId}`, existingBlockId);
            
            pageId = existingBlockId;
            
            // 获取文档的所有子块
            let childBlocks = await getChildBlocks(pageId);
            
            // 删除所有子块（保留文档本身）
            if (!isEmptyValue(childBlocks) && childBlocks.length > 0) {
                for (let block of childBlocks) {
                    await deleteBlock(block.id);
                }
            }
            
            // 更新文档第一段内容
            await updateBlock("markdown", markdown, pageId);
            
            debugMessage(pluginConfigData.debug.isDebug, `文档内容已更新: ${memoId}`);
        } else {
            // 文档不存在，创建新文档
            debugMessage(pluginConfigData.debug.isDebug, `创建新文档: ${memoId}`);
            
            pageId = await createDocWithMd(notebookId, path, markdown);

            if (isEmptyValue(pageId)) {
                debugMessage(pluginConfigData.debug.isDebug, `获取页面失败！`);
                return;
            }
        }

        if (contents[0] && contents[0].type === contentsType.embedded) {
            let response: IResGetChildBlock[] = await getChildBlocks(pageId);
            if (!isEmptyValue(response) && response.length > 0) {
                let blockId = response[0].id;
                this.blockIdLinkEmbeddedContent[blockId] = contents[0].content;
            }
        }

        let newContents = contents.slice(1);
        await this.saveContents(pageId, newContents);

        await this.saveAfter(pageId, newMemo);
    }


    protected async batchSaveSameDocument() {
        DataHandleBase.sortMemos(this.data.newMemos, true);

        for (let newMemo of this.data.newMemos) {
            debugMessage(pluginConfigData.debug.isDebug, "正在写入", newMemo);

            await this.saveSameDocument(newMemo);

            debugMessage(pluginConfigData.debug.isDebug, `Memos/${newMemo.id} 写入完成`);
        }
    }

    /**
     * 通过 Blinko ID / UID 查找已存在的块，优先更新旧块而不是重复新建。
     * 这样即使同一条 Blinko 笔记在不同日期的日记中已有旧同步记录，也不会再重复创建。
     */
    protected async findExistingBlockByMemoId(memoId: string, memoUid: string): Promise<string | null> {
        let existingBlockId = this.memoIdLinkBlockId[memoId] || this.memoUidLinkBlockId[memoUid];
        if (!isEmptyValue(existingBlockId)) {
            return existingBlockId;
        }

        const attrNames = [this.customMemoIdAttr, this.customMemoUidAttr, "memo-id", "memo-uid"];
        const matches: string[] = [];

        for (const attrName of attrNames) {
            const results = await SiYuanApiService.getAttrByName(attrName);
            if (isEmptyValue(results) || results.length === 0) {
                continue;
            }

            for (const result of results) {
                if (result.value === memoId || result.value === memoUid) {
                    matches.push(result.block_id);
                }
            }
        }

        if (matches.length === 0) {
            return null;
        }

        matches.sort((a, b) => b.localeCompare(a));
        return matches[0];
    }

    /**
     * 保存到同一份文档
     * @param newMemo
     * @protected
     */
    protected async saveSameDocument(newMemo: any) {
        let notebookId = pluginConfigData.base.notebook;
        let path = pluginConfigData.base.docPath;
        let response: IResdoOperations[];
        let title = `- ${newMemo.title}`;

        // 检查是否已存在 - 同时检查 ID 和 UID；若当前会话中没有映射，则回退扫描全局属性，优先更新旧块而不是重复新建
        let memoId = newMemo.id;
        let memoUid = newMemo.uid;
        let existingBlockId = await this.findExistingBlockByMemoId(memoId, memoUid);

        debugMessage(pluginConfigData.debug.isDebug, `[同一文档] 检查笔记是否存在: memoId=${memoId}, memoUid=${memoUid}`);
        debugMessage(pluginConfigData.debug.isDebug, `[同一文档] 从ID查找: ${this.memoIdLinkBlockId[memoId]}`);
        debugMessage(pluginConfigData.debug.isDebug, `[同一文档] 从UID查找: ${this.memoUidLinkBlockId[memoUid]}`);
        debugMessage(pluginConfigData.debug.isDebug, `[同一文档] 最终结果: existingBlockId=${existingBlockId}`);

        // 获取页面ID
        let pageId = await SiYuanApiService.getDocumentIdByHPath(notebookId, path);
        if (isEmptyValue(pageId)) {
            debugMessage(pluginConfigData.debug.isDebug, "文档ID获取失败", pageId);
            return ;
        }

        if (!isEmptyValue(existingBlockId)) {
            // 已存在，更新内容
            debugMessage(pluginConfigData.debug.isDebug, `块已存在，更新内容: ${memoId}`, existingBlockId);
            
            // 获取该块的所有子块
            let childBlocks = await getChildBlocks(existingBlockId);
            
            // 删除所有子块
            if (!isEmptyValue(childBlocks) && childBlocks.length > 0) {
                for (let block of childBlocks) {
                    await deleteBlock(block.id);
                }
            }
            
            // 更新标题块
            await updateBlock("markdown", title, existingBlockId);
            
            // 重新添加内容
            let titleBlockId = existingBlockId;
            let childResponse = await getChildBlocks(titleBlockId);
            if (!isEmptyValue(childResponse) && childResponse.length > 0) {
                titleBlockId = childResponse[0].id;
            }
            
            let contents = newMemo.contents;
            await this.saveContents(titleBlockId, contents);
            await this.saveAfter(titleBlockId, newMemo);
            
            debugMessage(pluginConfigData.debug.isDebug, `块内容已更新: ${memoId}`);
        } else {
            // 不存在，创建新块
            debugMessage(pluginConfigData.debug.isDebug, `创建新块: ${memoId}`);
            
            // 添加标题
            if (pluginConfigData.base.memosSort === memosSortKey.asc) {
                response = await appendBlock("markdown", title, pageId);
            } else if (pluginConfigData.base.memosSort === memosSortKey.desc) {
                response = await prependBlock("markdown", title, pageId);
            } else {
                return;
            }

            await this.saveBlocks(response, newMemo);
        }
    }


    protected async batchSaveDailyNotes() {
        DataHandleBase.sortMemos(this.data.newMemos, true);

        for (let newMemo of this.data.newMemos) {
            debugMessage(pluginConfigData.debug.isDebug, "正在写入", newMemo);

            await this.saveDailyNotes(newMemo);

            debugMessage(pluginConfigData.debug.isDebug, `Memos/${newMemo.id} 写入完成`);
        }
    }

    /**
     * 保存为 Daily Notes
     * @param newMemo
     * @protected
     */
    protected async saveDailyNotes(newMemo: any) {
        let notebookId = pluginConfigData.base.notebook;
        let title = `- ${newMemo.title}`;
        let datetime = newMemo.updateTime;
        
        // 检查是否已存在 - 同时检查 ID 和 UID；当同一 Blinko 笔记在不同日期的日记中已同步过时，优先更新旧块而不是新建
        let memoId = newMemo.id;
        let memoUid = newMemo.uid;
        let existingBlockId = await this.findExistingBlockByMemoId(memoId, memoUid);

        if (!isEmptyValue(existingBlockId)) {
            // 已存在，更新内容
            // 构建完整的 Markdown 内容(标题 + 内容块)
            let contents = newMemo.contents;
            let fullMarkdown = title; // 以 "- 时间戳" 开始
            
            if (!isEmptyValue(contents) && contents.length > 0) {
                // 将所有内容块合并,每个内容块前添加两个换行和两个空格(表示列表项的子内容)
                for (let c of contents) {
                    fullMarkdown += "\n\n  " + c.content.split('\n').join('\n  '); // 处理多行内容的缩进
                }
            }
            
            // 一次性更新整个列表项块的内容
            await updateBlock("markdown", fullMarkdown, existingBlockId);
            
            // 给标题块本身设置属性（不是子块）
            await this.saveAfter(existingBlockId, newMemo);
        } else {
            // 不存在，创建新块
            // 同样构建完整的 Markdown 内容
            let contents = newMemo.contents;
            let fullMarkdown = title; // 以 "- 时间戳" 开始
            
            if (!isEmptyValue(contents) && contents.length > 0) {
                // 将所有内容块合并
                for (let c of contents) {
                    fullMarkdown += "\n\n  " + c.content.split('\n').join('\n  ');
                }
            }
            
            let response: IResdoOperations[];
            if (pluginConfigData.base.memosSort === memosSortKey.asc) {
                response = await SiYuanApiService.appendDailyNoteBlockByDatetime(notebookId, fullMarkdown, datetime);
            } else if (pluginConfigData.base.memosSort === memosSortKey.desc) {
                response = await SiYuanApiService.prependDailyNoteBlockByDatetime(notebookId, fullMarkdown, datetime);
            } else {
                return;
            }
            
            // 新建块时只需要设置属性,不需要再追加内容
            if (!isEmptyValue(response) && response.length > 0) {
                let blockId = SiYuanApiService.getBlockId(response);
                await this.saveAfter(blockId, newMemo);
            }
        }
    }

    /**
     * 保存为块
     * @param response
     * @param newMemo
     * @protected
     */
    protected async saveBlocks(response: IResdoOperations[], newMemo: any) {
        if (isEmptyValue(response) || response.length === 0) {
            debugMessage(pluginConfigData.debug.isDebug, "列表块ID获取失败", response)
            return ;
        }

        let ListBlockId = SiYuanApiService.getBlockId(response);

        let childBlocks = await getChildBlocks(ListBlockId);

        if (isEmptyValue(childBlocks) || childBlocks.length === 0) {
            debugMessage(pluginConfigData.debug.isDebug, "标题块ID获取失败", childBlocks)
            return ;
        }

        let titleBlockId = childBlocks[0].id;
        let contents = newMemo.contents;
        await this.saveContents(titleBlockId, contents);

        await this.saveAfter(titleBlockId, newMemo);
    }

    /**
     * 批量写入内容
     * @param titleBlockId
     * @param contents
     * @protected
     */
    protected async saveContents(titleBlockId: string, contents: IContent[]) : Promise<void> {
        for (let c of contents) {
            let response: IResdoOperations[] = await appendBlock("markdown", c.content, titleBlockId);
            if (!isEmptyValue(response) && c.type === contentsType.embedded) {
                let blockId = SiYuanApiService.getBlockId(response);
                this.blockIdLinkEmbeddedContent[blockId] = c.content;
            }
        }
    }

    /**
     * 保存后处理
     * @param id
     * @param memo
     * @protected
     */
    protected async saveAfter(id: string, memo: any) {
        await this.updateDict(id, memo);
        await this.setCustomAttrs(id, memo);
    }


    /**
     * 更新字典
     * @param blockId
     * @param newMemo
     * @protected
     */
    protected async updateDict(blockId: string, newMemo: INewMemo) {
        debugMessage(pluginConfigData.debug.isDebug, `正在更新字典...`);

        this.memoIdLinkBlockId[newMemo.id] = blockId;
        this.memoUidLinkBlockId[newMemo.uid] = blockId;

        debugMessage(pluginConfigData.debug.isDebug, `更新完成！`);
    }

    /**
     * 设置块属性
     * @param blockId
     * @param newMemo
     * @protected
     */
    protected async setCustomAttrs(blockId: string, newMemo: any) {
        let attrs = {};
        attrs[this.customMemoIdAttr] = newMemo.id;
        attrs[this.customMemoUidAttr] = newMemo.uid;
        
        await setBlockAttrs(blockId, attrs);
    }

    /**
     * 批量处理引用
     */
    protected abstract handleRelations(): Promise<void>;

    /**
     * 处理引用
     * @param blockId
     * @param relatedBlockId
     * @param relatedMemoId
     * @protected
     */
    protected async handleRelation(blockId: string, relatedBlockId: string, relatedMemoId: string) {
        const content = `((${relatedBlockId} "@${relatedMemoId}"))`;
        await appendBlock("markdown", content, blockId);
    }

    /**
     * 批量处理嵌入内容
     * @protected
     */
    protected async handleEmbeddedContents() : Promise<void> {
        for (let blockId in this.blockIdLinkEmbeddedContent) {
            let uid = this.blockIdLinkEmbeddedContent[blockId];
            let relatedBlockId = this.memoUidLinkBlockId[uid];
            await this.handleEmbeddedContent(blockId, relatedBlockId);
        }
    }

    /**
     * 处理嵌入内容
     * @param blockId
     * @param relatedBlockId
     * @protected
     */
    protected async handleEmbeddedContent(blockId: string, relatedBlockId: string) : Promise<void> {
        let content = `{{select * from blocks where id="${relatedBlockId}"}}`;
        await updateBlock("markdown", content, blockId);
    }


    // **************************************** 数据清理 ****************************************


    /**
     * 清理数据
     * @protected
     */
    protected async clearData(): Promise<void>{
        // 清理旧数据
        debugMessage(pluginConfigData.debug.isDebug, "正在清理旧数据...");

        if (this.nowDeleteMode === deleteMode.blockId) {
            await this.deleteIdList();
        } else if (this.nowDeleteMode === deleteMode.path) {
            await this.deletePathList();
        }

        debugMessage(pluginConfigData.debug.isDebug, "清理完成！");
    }

    /**
     * 根据 BlockId 删除旧数据
     */
    async deleteIdList() : Promise<void> {
        for (let blockId of this.deleteList) {
            await deleteBlock(blockId);
        }
    }

    /**
     * 根据路径删除旧数据
     */
    async deletePathList() : Promise<void> {
        for (let path of this.deleteList) {
            await removeDoc(pluginConfigData.base.notebook, path);
        }
    }
}

