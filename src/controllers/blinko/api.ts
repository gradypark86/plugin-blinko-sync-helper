/*
 * @Author: gradypark86 gradypark@yeah.net
 * @Date: 2025-10-08 14:45
 * @LastEditors: gradypark86 gradypark@yeah.net
 * @LastEditTime: 2025-10-08 14:45
 * @FilePath: \plugin-memos-sync-helper\src\controllers\blinko\api.ts
 * @Description: 
 */
import { METHOD } from "@/constants/utils/request";
import { Requests } from "@/utils/requests";
import { IResListNotes, IResLogin, IReqLogin, IResAuthStatus } from "@/types/blinko/api";

/**
 * 用户登录 - 用于验证服务器地址和 token
 * 注意: 这个端点需要用户名和密码,不是用 token 校验
 * @param name - 用户名
 * @param password - 密码
 * @constructor
 */
export async function Login(name: string, password: string): Promise<IResLogin> {
    const data: IReqLogin = { name, password };
    return await Requests.send(METHOD.POST, "/api/v1/user/login", data);
}

/**
 * 获取用户详情 - 使用 token 获取当前用户信息
 * @param id - 可选的用户 ID,不传则获取当前登录用户信息
 * @constructor
 */
export async function GetUserDetail(id?: number): Promise<IResAuthStatus> {
    const params = id ? { id } : {};
    return await Requests.send(METHOD.GET, "/api/v1/user/detail", params);
}

/**
 * 列出带有分页和过滤器的笔记
 * 注意: Blinko API 直接返回笔记数组,不是包含 list 字段的对象
 * @param page - 页码
 * @param size - 每页大小
 * @param orderBy - 排序方式 'asc' | 'desc'
 * @param searchText - 搜索文本
 * @param tagId - 标签 ID
 * @param type - 笔记类型: 0-BLINKO, 1-NOTE, 2-TODO, -1-全部
 * @param isArchived - 是否归档
 * @param startDate - 开始日期
 * @param endDate - 结束日期
 * @returns 直接返回笔记数组
 * @constructor
 */
export async function ListNotes(
    page: number = 1,
    size: number = 30,
    orderBy: 'asc' | 'desc' = 'desc',
    searchText?: string,
    tagId?: number | null,
    type: number = -1,
    isArchived: boolean = false,
    startDate?: Date | string | null,
    endDate?: Date | string | null
): Promise<IResListNotes> {
    const params: any = {
        page,
        size,
        orderBy,
        type,
        isArchived,
        isRecycle: false
    };

    if (searchText) params.searchText = searchText;
    if (tagId !== undefined && tagId !== null) params.tagId = tagId;
    if (startDate) params.startDate = startDate;
    if (endDate) params.endDate = endDate;

    // 注意: API 直接返回数组
    return await Requests.send(METHOD.POST, '/api/v1/note/list', params);
}

/**
 * 获取笔记详情
 * @param id - 笔记 ID
 * @constructor
 */
export async function GetNoteDetail(id: number) {
    return await Requests.send(METHOD.POST, '/api/v1/note/detail', { id });
}

/**
 * 按名称下载资源
 * @param path - 资源路径 (例如: /api/file/xxx.png)
 * @constructor
 */
export async function DownloadResourceByPath(path: string) {
    return await Requests.get(path);
}

/**
 * 获取标签列表
 * @constructor
 */
export async function ListTags() {
    return await Requests.send(METHOD.POST, '/api/v1/tags/list');
}
