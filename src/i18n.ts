/** SiYuan loads plugins before the UI is ready in some clients. */
export function tr(zh: string, en: string): string {
    const lang = typeof window === "undefined" ? undefined : window.siyuan?.config?.lang;
    return !lang || lang.startsWith("zh") ? zh : en;
}
