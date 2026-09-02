import {
    request,
    render,
    appendBlock,
    createDocWithMd,
    getIDsByHPath,
    getNotebookConf,
    prependBlock,
    renderSprig,
    setBlockAttrs,
    sql,
    getChildBlocks,
    deleteBlock,
    insertBlock
} from "./api";
import {pluginConfigData} from "@/index";
import {isEmptyValue} from "@/utils";
import {IResdoOperations} from "@/types/siyuan/api";
import {formatDate} from "@/utils/misc/time";
import moment from "moment";
import {syncPlanKey} from "@/constants/components/select";


export class SiYuanApiService {
    /**
     * 根据文档名称获取文档块
     * @param name - 文档名称
     */
    static async getDocumentBlockByName(name: string): Promise<Block[]> {
        let sqlScript = `SELECT * FROM blocks WHERE content='${name}' && type='d'`;
        return await sql(sqlScript);
    }

    /**
     * 根据文档名称获取对应的文档ID，若不存在，自动创建
     * @param name - 文档名称
     */
    static async getDocumentIdByName(name: string): Promise<string> {
        let notebook = pluginConfigData.base.notebook;
        let notebookConfig = await getNotebookConf(notebook);

        if (isEmptyValue(notebookConfig)) {
            return
        }

        let notebookId = notebookConfig.conf.refCreateSaveBox === "" ? notebook : notebookConfig.conf.refCreateSaveBox;
        let subjectPath = notebookConfig.conf.refCreateSavePath;

        let documentId: string;

        // 查询文档块
        let documentBlocks = await this.getDocumentBlockByName(name);

        // 判断是否已存在文档块，若不存在，则自行创建
        if (isEmptyValue(documentBlocks) || documentBlocks.length === 0) {
            // 不存在，自行创建
            let path = `${subjectPath}/${name}`;
            documentId = await createDocWithMd(notebookId, path, "");
        } else {
            // 存在，获取ID
            documentId = documentBlocks[0].id;
        }

        return documentId
    }

    /**
     * 根据人类可读路径获取文档ID
     * @param notebookId
     * @param path
     * @param useTemplate - 是否使用模板
     * @param templatePath - 模板路径
     */
    static async getDocumentIdByHPath(notebookId: string, path: string): Promise<string> {
        let responseData = await getIDsByHPath(notebookId, path);

        if (!isEmptyValue(responseData) && responseData.length > 0) {
            return responseData[0];
        }

        // 自动创建
        const docID = await createDocWithMd(notebookId, path, "");
        if (pluginConfigData.base.syncPlan === syncPlanKey.dailyNotes && pluginConfigData.base.useTemplate) {
            // 获取模板路径
            let notebookConfig = await getNotebookConf(pluginConfigData.base.notebook);
            let dailyNoteTemplatePath = notebookConfig.conf.dailyNoteTemplatePath;
            if (isEmptyValue(dailyNoteTemplatePath)) {
                return docID;
            }
            const system = await request('/api/system/getConf');
            dailyNoteTemplatePath = system.conf.system.dataDir + '/templates' + dailyNoteTemplatePath;

            // 渲染模板
            const res = await render(docID, dailyNoteTemplatePath);
            await prependBlock('dom', res.content, docID);
        }
        return docID;
    }

    /**
     * 根据属性名和属性值获取属性信息
     * @param name
     * @param value
     */
    static async getAttributes(name: string, value: string) {
        let sqlScript = `SELECT * FROM attributes WHERE name='${name}' && value='${value}'`;
        return await sql(sqlScript);
    }

    /**
     * 根据属性名获取属性信息
     * @param name
     */
    static async getAttrByName(name: string) {
        // 改用blocks表查询，因为attributes表可能不索引所有块类型
        let sqlScript = `SELECT id AS block_id, ial FROM blocks WHERE ial LIKE '%${name}=%'`;
        let results = await sql(sqlScript);
        
        // 解析 IAL (Inline Attribute List) 提取属性值
        return results.map(row => {
            const ial = row.ial || '';
            // IAL 格式: {: custom-memo-id="20" custom-memo-uid="20"}
            const match = ial.match(new RegExp(`${name}=["']([^"']+)["']`));
            return {
                block_id: row.block_id,
                value: match ? match[1] : null
            };
        }).filter(item => item.value !== null);
    }

    /**
     * 解析响应参数，获取对应的 block Id
     * @param response
     */
    static getBlockId(response : IResdoOperations[]) {
        return response[0].doOperations[0].id;
    }

    static async getDailyNotePath(notebookId: string, datetime: string) {
        let dailyNoteSavePath: string = "";

        if (isEmptyValue(pluginConfigData.base.docPath)) {
            // 读取笔记本配置
            let responseData = await getNotebookConf(notebookId);

            if (isEmptyValue(responseData)) {
                return;
            }

            dailyNoteSavePath = responseData.conf.dailyNoteSavePath;
        } else {
            dailyNoteSavePath = pluginConfigData.base.docPath;
        }

        let dateString = formatDate(datetime);
        let sprig = `toDate "2006-01-02" "${dateString}"`;
        dailyNoteSavePath = dailyNoteSavePath.replace(/now/g, sprig);

        return await renderSprig(dailyNoteSavePath);
    }

    static async getDailyNotePageId(notebookId: string, datetime: string) : Promise<string> {
        let hpath = await SiYuanApiService.getDailyNotePath(notebookId, datetime);
        let pageId = await SiYuanApiService.getDocumentIdByHPath(notebookId, hpath);
        const formatDatetime = moment(datetime).format('YYYYMMDD');
        let attrs = {};
        let attrName = `custom-dailynote-${formatDatetime}`;
        attrs[attrName] = formatDatetime;
        await setBlockAttrs(pageId, attrs);
        return pageId;
    }

    /**
     * 在日记中查找指定标题的块ID
     * @param notebookId - 笔记本ID
     * @param datetime - 日期时间
     * @param heading - 标题内容(如 "## blinko")
     * @returns 标题块ID,如果未找到则返回null
     */
    static async findHeadingInDailyNote(notebookId: string, datetime: string, heading: string): Promise<string | null> {
        if (isEmptyValue(heading)) {
            return null;
        }

        const pageId = await SiYuanApiService.getDailyNotePageId(notebookId, datetime);
        
        // 解析标题配置: 提取等级和文本
        // 例如: "## Blinko" -> level=2, text="Blinko"
        //      "### 笔记" -> level=3, text="笔记"
        //      "Blinko" -> level=null, text="Blinko"
        const headingMatch = heading.match(/^(#{1,6})\s+(.+)$/);
        
        let headingLevel: number | null = null;
        let headingText: string;
        
        if (headingMatch) {
            // 有明确的等级标记
            headingLevel = headingMatch[1].length; // # 的数量
            headingText = headingMatch[2].trim();
        } else {
            // 没有等级标记,只匹配文本
            headingText = heading.trim();
        }
        
        if (isEmptyValue(headingText)) {
            return null;
        }

        // 构建 SQL 查询
        let sqlScript: string;
        if (headingLevel !== null) {
            // 严格匹配标题等级和文本
            // subtype 字段: h1, h2, h3, h4, h5, h6
            const subtypeValue = `h${headingLevel}`;
            sqlScript = `SELECT * FROM blocks WHERE root_id='${pageId}' AND type='h' AND subtype='${subtypeValue}' AND content='${headingText}'`;
        } else {
            // 只匹配文本,不限制等级
            sqlScript = `SELECT * FROM blocks WHERE root_id='${pageId}' AND type='h' AND content='${headingText}'`;
        }
        
        const results = await sql(sqlScript);
        
        if (!isEmptyValue(results) && results.length > 0) {
            // 返回第一个匹配的标题块ID
            return results[0].id;
        }
        
        return null;
    }

    /**
     * 查找标题下的无序列表块
     * @param headingId 标题块ID
     * @returns 无序列表块的ID,如果没有则返回null
     */
    static async findListBlockUnderHeading(headingId: string): Promise<string | null> {
        // 兼容旧版思源：列表块可能仍是标题的子块
        const childBlocks = await getChildBlocks(headingId);
        const listBlock = childBlocks?.find(block => block.type === 'l' &&
            ((block as any).subType === 'u' || block.subtype === 'u'));
        if (listBlock) {
            return listBlock.id;
        }

        // v3.8.1 起标题是叶子块，标题下的内容必须作为同级块插入。
        // 找到标题所在容器后，在标题之后查找紧邻的无序列表块。
        const headingRows = await sql(`SELECT parent_id, root_id FROM blocks WHERE id='${headingId}'`);
        if (isEmptyValue(headingRows) || headingRows.length === 0) {
            return null;
        }

        const parentId = headingRows[0].parent_id || headingRows[0].root_id;
        const siblingBlocks = await getChildBlocks(parentId);
        const headingIndex = siblingBlocks.findIndex(block => block.id === headingId);

        if (headingIndex < 0) {
            return null;
        }

        for (const block of siblingBlocks.slice(headingIndex + 1)) {
            // 下一个标题表示当前标题区域结束，避免误用后续标题的列表。
            if (block.type === 'h') {
                break;
            }
            if (block.type === 'l' &&
                ((block as any).subType === 'u' || block.subtype === 'u')) {
                return block.id;
            }
        }

        return null;
    }

    /**
     * 查找列表块下的最后一个列表项
     * @param listBlockId 列表块ID
     * @returns 最后一个列表项的ID,如果没有则返回null
     */
    static async findLastListItemInList(listBlockId: string): Promise<string | null> {
        // 获取列表块的所有子块(即列表项)
        const {getChildBlocks} = await import("./api");
        const childBlocks = await getChildBlocks(listBlockId);
        
        if (isEmptyValue(childBlocks) || childBlocks.length === 0) {
            return null;
        }
        
        // 筛选出列表项块 (type='i')
        const listItems = childBlocks.filter(block => block.type === 'i');
        
        if (listItems.length > 0) {
            // 按 ID 排序(ID 包含时间戳),取最后一个
            listItems.sort((a, b) => b.id.localeCompare(a.id));
            return listItems[0].id;
        }
        
        return null;
    }

    static async appendDailyNoteBlockByDatetime(notebookId: string, data: string, datetime: string): Promise<IResdoOperations[]> {
        // 检查是否配置了目标标题
        const targetHeading = pluginConfigData.base.dailyNoteHeading;
        
        if (!isEmptyValue(targetHeading)) {
            // 尝试查找指定标题
            const headingId = await SiYuanApiService.findHeadingInDailyNote(notebookId, datetime, targetHeading);
            
            if (headingId) {
                // 删除标题后的空段落块(如果存在)
                await SiYuanApiService.removeEmptyParagraphAfterHeading(headingId);
                
                // 查找标题下是否已有无序列表块
                const listBlockId = await SiYuanApiService.findListBlockUnderHeading(headingId);
                
                if (listBlockId) {
                    // 已有列表块,查找最后一个列表项
                    const lastListItemId = await SiYuanApiService.findLastListItemInList(listBlockId);
                    
                    if (lastListItemId) {
                        // 在最后一个列表项之后插入新列表项 (作为兄弟节点)
                        const {insertBlock} = await import("./api");
                        const result = await insertBlock("markdown", data, undefined, lastListItemId, listBlockId);
                        return result;
                    } else {
                        // 列表块存在但为空,追加到列表块中
                        const result = await appendBlock("markdown", data, listBlockId);
                        return result;
                    }
                } else {
                    // 标题是叶子块，必须将首个列表项插入到标题之后，而不是作为标题子块。
                    const result = await insertBlock("markdown", data, undefined, headingId);
                    return result;
                }
            }
        }
        
        // 未配置标题或未找到标题,追加到文档末尾
        let pageId = await SiYuanApiService.getDailyNotePageId(notebookId, datetime);
        return await appendBlock("markdown", data, pageId);
    }

    static async prependDailyNoteBlockByDatetime(notebookId: string, data: string, datetime: string): Promise<IResdoOperations[]> {
        // 检查是否配置了目标标题
        const targetHeading = pluginConfigData.base.dailyNoteHeading;
        
        if (!isEmptyValue(targetHeading)) {
            // 尝试查找指定标题
            const headingId = await SiYuanApiService.findHeadingInDailyNote(notebookId, datetime, targetHeading);
            
            if (headingId) {
                // 删除标题后的空段落块(如果存在)
                await SiYuanApiService.removeEmptyParagraphAfterHeading(headingId);
                
                // 查找标题下是否已有无序列表块
                const listBlockId = await SiYuanApiService.findListBlockUnderHeading(headingId);
                
                if (listBlockId) {
                    // 已有列表块,直接追加到列表块中(会插入到列表开头)
                    return await prependBlock("markdown", data, listBlockId);
                } else {
                    // 标题是叶子块，必须将首个列表项插入到标题之后。
                    return await insertBlock("markdown", data, undefined, headingId);
                }
            }
        }
        
        // 未配置标题或未找到标题,前置到文档开头
        let pageId = await SiYuanApiService.getDailyNotePageId(notebookId, datetime);
        return await prependBlock("markdown", data, pageId);
    }
    
    /**
     * 删除标题后的空段落块
     * @param headingId 标题块ID
     */
    static async removeEmptyParagraphAfterHeading(headingId: string): Promise<void> {
        try {
            // 获取标题的子块
            const childBlocks = await getChildBlocks(headingId);
            
            if (!isEmptyValue(childBlocks) && childBlocks.length > 0) {
                // 检查第一个子块是否是空段落
                const firstChild = childBlocks[0];
                
                // 查询第一个子块的详细信息
                const sqlScript = `SELECT * FROM blocks WHERE id='${firstChild.id}'`;
                const results = await sql(sqlScript);
                
                if (!isEmptyValue(results) && results.length > 0) {
                    const block = results[0];
                    // 如果是段落块(type='p')且内容为空或只有空白字符
                    if (block.type === 'p' && (isEmptyValue(block.content) || block.content.trim() === '')) {
                        await deleteBlock(firstChild.id);
                    }
                }
            }
        } catch (error) {
            // 忽略错误,不影响主流程
            console.warn('删除空段落失败:', error);
        }
    }
}




