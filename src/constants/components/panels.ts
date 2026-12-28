import type {ITab} from "@/types/components/tab";
import {tr} from "@/i18n";


export enum panelKey {
    base,
    advanced,
    special,
    debug
}

export const PANELS: ITab[] = [
    {
        key: panelKey.base,
        text: tr("基础配置", "General"),
        icon: `#iconSettings`
    },
    {
        key: panelKey.advanced,
        text: tr("高级配置", "Formatting"),
        icon: `#iconPlugin`
    },
    {
        key: panelKey.special,
        text: tr("过滤配置", "Filters"),
        icon: `#iconFilter`
    },
    {
        key: panelKey.debug,
        text: tr("调试配置", "Debug"),
        icon: `#iconBug`
    }
]
