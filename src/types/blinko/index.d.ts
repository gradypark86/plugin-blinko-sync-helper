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
    references?: { toNoteId: number }[];
    referencedBy?: { fromNoteId: number }[];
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
    parent?: number;
    metadata?: { path?: string };
    accountId: number;
    createdAt?: Date | string;
    updatedAt?: Date | string;
}
