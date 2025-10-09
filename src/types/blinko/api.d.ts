/*
 * @Author: gradypark86 gradypark@yeah.net
 * @Date: 2025-10-08 14:45
 * @LastEditors: gradypark86 gradypark@yeah.net
 * @LastEditTime: 2025-10-08 14:45
 * @FilePath: \plugin-memos-sync-helper\src\types\blinko\api.d.ts
 * @Description: 
 */
import { IBlinkoNote } from "./index";

// API 列表响应类型
// Blinko API 直接返回数组,不是包含 list 字段的对象
export type IResListNotes = IBlinkoNote[];

// 如果需要包装类型,可以使用这个
export interface IResListNotesWrapped {
    notes: IBlinkoNote[];
    total: number;
}

// API 登录请求类型
export interface IReqLogin {
    name: string;
    password: string;
}

// API 登录响应类型
export interface IResLogin {
    id: number;
    name: string;
    nickname: string;
    role: string;
    token: string;
    image: string | null;
    loginType: string;
}

// API 认证状态响应 (用户详情)
export interface IResAuthStatus {
    id: number;
    name: string;
    nickName: string;
    token: string;
    isLinked: boolean;
    loginType: string;
    image: string | null;
    role: string;
}
