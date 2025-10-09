/*
 * @Author: gradypark86 gradypark@yeah.net
 * @Date: 2025-10-08 14:45
 * @LastEditors: gradypark86 gradypark@yeah.net
 * @LastEditTime: 2025-10-08 14:45
 * @FilePath: \plugin-memos-sync-helper\src\types\blinko\index.d.ts
 * @Description: 
 */
// Blinko Note 类型定义
export interface IBlinkoNote {
    id: number;
    type: number; // 0: BLINKO, 1: NOTE, 2: TODO
    content: string;
    isArchived: boolean;
    isRecycle: boolean;
    isShare: boolean;
    isTop: boolean;
    sharePassword?: string;
    shareEncryptedUrl?: string;
    shareExpiryDate?: Date | null;
    accountId: number;
    createdAt: Date | string;
    updatedAt: Date | string;
    metadata?: any;
    attachments?: IBlinkoAttachment[];
    tags?: IBlinkoTagToNote[];
}

// Blinko 附件类型
export interface IBlinkoAttachment {
    id: number;
    name: string;
    path: string;
    size: string | number;
    type: string;
    noteId: number;
    sortOrder?: number;
    createdAt?: Date | string;
    updatedAt?: Date | string;
}

// Blinko 标签关联类型
export interface IBlinkoTagToNote {
    id: number;
    noteId: number;
    tagId: number;
    tag: IBlinkoTag;
}

// Blinko 标签类型
export interface IBlinkoTag {
    id: number;
    name: string;
    accountId: number;
    createdAt?: Date | string;
    updatedAt?: Date | string;
}

// Blinko 用户信息类型
export interface IBlinkoUser {
    id: number;
    name: string;
    nickname: string;
    email?: string;
    image?: string;
    role?: string;
}

// Blinko 获取笔记响应类型
export interface IResGetBlinko {
    new: IBlinkoNote[];
    old: IBlinkoNote[];
}
