/*
 * @Author: gradypark86 gradypark@yeah.net
 * @Date: 2025-10-08 14:45
 * @LastEditors: gradypark86 gradypark@yeah.net
 * @LastEditTime: 2025-10-08 14:45
 * @FilePath: \plugin-memos-sync-helper\src\controllers\blinko\test-map.ts
 * @Description: Blinko API 测试映射
 */

/**
 * Blinko API 测试指南
 * 
 * 1. Token 校验方法:
 *    - 使用 /api/v1/user/detail 端点
 *    - 在 Authorization header 中传入: Bearer {token}
 *    - 如果返回用户信息(包含 id, name, role 等),说明 token 有效
 * 
 * 2. 获取笔记列表:
 *    - 使用 /api/v1/note/list 端点
 *    - POST 请求,JSON 格式的请求体
 *    - 参数: { page, size, orderBy, type, isArchived, isRecycle }
 * 
 * 3. 常用的 API 端点:
 *    - /api/v1/user/detail - 获取用户详情(验证 token)
 *    - /api/v1/note/list - 获取笔记列表
 *    - /api/v1/note/detail - 获取单个笔记详情
 *    - /api/v1/tags/list - 获取标签列表
 *    - /api/file/{path} - 下载附件资源
 * 
 * 4. 笔记类型 (type):
 *    - 0: BLINKO (短笔记)
 *    - 1: NOTE (长笔记)
 *    - 2: TODO (待办事项)
 *    - -1: 全部类型
 */

export const BLINKO_API_TEST_MAP = {
    userDetail: {
        method: 'GET',
        path: '/api/v1/user/detail',
        description: '获取用户详情,用于验证 token 是否有效',
        requireAuth: true,
        params: {
            id: '可选,不传则获取当前登录用户'
        }
    },
    noteList: {
        method: 'POST',
        path: '/api/v1/note/list',
        description: '获取笔记列表',
        requireAuth: true,
        body: {
            page: 1,
            size: 30,
            orderBy: 'desc', // 'asc' | 'desc'
            type: -1, // 0: BLINKO, 1: NOTE, 2: TODO, -1: 全部
            isArchived: false,
            isRecycle: false
        }
    },
    tagsList: {
        method: 'POST',
        path: '/api/v1/tags/list',
        description: '获取标签列表',
        requireAuth: true
    }
};