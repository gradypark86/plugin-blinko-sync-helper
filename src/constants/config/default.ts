import type {IConfig} from "@/types/config/default";

import {memosSortKey, checkSyncMemosKey, syncPlanKey, tagFilterKey, versionKey} from "@/constants/components/select"

// Blinko 默认版本 (对应 versionKey.blinko)
const DEFAULT_VERSION = versionKey.blinko;

export const DEFAULT_CONFIG: IConfig = {
    base: {
        version: DEFAULT_VERSION,
        host: "",
        token: "",
        syncPlan: syncPlanKey.dailyNotes,
        notebook: "",
        docPath: "",
        useTemplate: false,
        resourceSavePath: "assets/blinko/resources",
        memosSort: memosSortKey.asc,
        checkSyncMemos: checkSyncMemosKey.start,
        dailyNoteHeading: ""
    },
    advanced: {
        formatDataTime: "YYYY-MM-DD HH:mm:ss",
        showCreateTime: false,
        isHandleHref: false,
        isHandleBacklinks: false,
        isHandleVideo: false,
        videoFormats: "mp4",
        isSuperLabel: false,
        labelName: "",
    },
    filter: {
        lastSyncTime: "2021-12-08 00:00:00",
        tagFilterMode: tagFilterKey.all,
        tagList: ""
    },
    debug: {
        isDebug: false,
        isAutoUpdateTime: false
    }
}