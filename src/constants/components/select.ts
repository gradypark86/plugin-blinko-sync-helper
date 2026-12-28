import {tr} from "@/i18n";

// These numeric values are stored in users' existing configurations.
export enum versionKey {
    blinko = 0
}

export enum syncPlanKey {
    dailyNotes = 0,
    singleDoc = 1,
    sameDoc = 2
}

export enum memosSortKey {
    desc = 0,
    asc = 1
}

export enum checkSyncMemosKey {
    no = 0,
    start = 1
}

export enum tagFilterKey {
    all = 0,
    syncNoTag = 1,
    notSyncNoTag = 2,
    syncSpecTag = 3,
    notSyncSpecTag = 4,
    syncSpecTagAndNoTag = 5,
    notSyncSpecTagAndNoTag = 6
}

export const SYNC_PLAN_OPTIONS = [
    {key: syncPlanKey.dailyNotes, text: tr("同步至 Daily Notes", "Daily notes")},
    {key: syncPlanKey.singleDoc, text: tr("同步为单独的文档", "One document per note")},
    {key: syncPlanKey.sameDoc, text: tr("同步至同一份文档", "One shared document")}
];

export const MEMOS_SORT_OPTIONS = [
    {key: memosSortKey.desc, text: tr("降序", "Newest first")},
    {key: memosSortKey.asc, text: tr("升序", "Oldest first")}
];

export const CHECK_SYNC_MEMOS_OPTIONS = [
    {key: checkSyncMemosKey.start, text: tr("启动后检查可同步的数据", "Check on startup")},
    {key: checkSyncMemosKey.no, text: tr("禁止检查可同步的数据", "Skip startup check")}
];

export const TAG_FILTER_OPTIONS = [
    {key: tagFilterKey.all, text: tr("同步所有数据", "All notes")},
    {key: tagFilterKey.syncNoTag, text: tr("仅同步无标签的数据", "Untagged notes only")},
    {key: tagFilterKey.notSyncNoTag, text: tr("不同步无标签的数据", "Tagged notes only")},
    {key: tagFilterKey.syncSpecTag, text: tr("仅同步指定标签的数据", "Matching tags only")},
    {key: tagFilterKey.notSyncSpecTag, text: tr("不同步指定标签的数据", "Exclude matching tags")},
    {key: tagFilterKey.syncSpecTagAndNoTag, text: tr("同步指定标签及无标签的数据", "Matching tags or untagged")},
    {key: tagFilterKey.notSyncSpecTagAndNoTag, text: tr("不同步指定标签及无标签的数据", "Exclude matching tags and untagged")}
];
