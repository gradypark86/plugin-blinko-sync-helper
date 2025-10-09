/*
 * @Author: gradypark86 gradypark@yeah.net
 * @Date: 2025-10-08 14:45
 * @LastEditors: gradypark86 gradypark@yeah.net
 * @LastEditTime: 2025-10-08 14:45
 * @FilePath: \plugin-memos-sync-helper\src\controllers\blinko\index.ts
 * @Description: Blinko 服务器控制器
 */
import { GetUserDetail, ListNotes } from "./api";
import { pluginConfigData } from "@/index";
import { debugMessage } from "@/utils";
import moment from "moment";

export class BlinkoServer {
    /**
     * 校验 Token 是否有效
     * 通过调用用户详情接口来验证 token
     */
    static async checkAccessToken(): Promise<boolean> {
        try {
            // 调用获取用户详情 API,如果 token 有效会返回用户信息
            const result = await GetUserDetail();
            
            // 如果返回了用户 ID,说明 token 有效
            return !!(result && result.id);
        } catch (error) {
            console.error("Blinko token 校验失败:", error);
            return false;
        }
    }

    /**
     * 检查是否存在可同步的数据
     * 检查是否有更新时间晚于上次同步时间的笔记
     */
    static async checkNew(): Promise<boolean> {
        try {
            debugMessage(pluginConfigData.debug.isDebug, "正在检查 Blinko 新数据...");
            
            const notes = await this.getAllNotes();
            
            debugMessage(pluginConfigData.debug.isDebug, `找到 ${notes.length} 条笔记`);
            
            return notes.length > 0;
        } catch (error) {
            console.error("检查 Blinko 新数据失败:", error);
            return false;
        }
    }

    /**
     * 获取所有符合条件的笔记
     * 只获取更新时间晚于上次同步时间的笔记
     */
    private static async getAllNotes() {
        debugMessage(pluginConfigData.debug.isDebug, "正在获取 Blinko 数据...");

        const lastSyncTime = pluginConfigData.filter.lastSyncTime; // 上次同步时间
        const pageSize: number = 100; // 每页大小
        let currentPage = 1;
        let allNotes = [];

        while (true) {
            // 调用 ListNotes API 获取一页数据
            const notes = await ListNotes(currentPage, pageSize);
            
            if (!notes || notes.length === 0) {
                break;
            }

            // 过滤出更新时间晚于等于 lastSyncTime 的笔记
            const filteredNotes = notes.filter(note => {
                if (!note.updatedAt) return false;
                const noteUpdateTime = moment(note.updatedAt);
                const lastSync = moment(lastSyncTime, "YYYY-MM-DD HH:mm:ss");
                return noteUpdateTime.isSameOrAfter(lastSync);
            });

            allNotes.push(...filteredNotes);

            // 如果这一页没有符合条件的笔记，或者笔记数量少于 pageSize，说明没有更多数据了
            if (filteredNotes.length < notes.length || notes.length < pageSize) {
                break;
            }

            currentPage++;
        }

        debugMessage(pluginConfigData.debug.isDebug, "Blinko 数据拉取结果", allNotes);

        return allNotes;
    }

    /**
     * 拉取 Blinko 数据
     * 返回新笔记和旧笔记
     */
    static async getBlinko() {
        try {
            const allNotes = await this.getAllNotes();

            debugMessage(pluginConfigData.debug.isDebug, "正在整理 Blinko 数据...");

            // 不再使用 old 数组来删除笔记
            // 更新的笔记会通过 CUSTOM_MEMO_ID 被识别并更新，不会被删除
            const result = {
                new: allNotes,
                old: []  // 空数组，不删除任何笔记
            };

            debugMessage(pluginConfigData.debug.isDebug, "整理结果", result);

            return result;
        } catch (error) {
            console.error("获取 Blinko 数据失败:", error);
            throw error;
        }
    }
}