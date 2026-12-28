import type {IConfig} from "@/types/config/default";
import {tr} from "@/i18n";

export function serverUrl(host: string): string {
    const url = new URL(host.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new Error(tr("请填写有效的 Blinko 服务器地址", "Enter a valid Blinko server URL"));
    }
    return url.href.replace(/\/+$/, "");
}

// Consume the response within the timeout, including reads of a stalled body.
export async function blinkoRequest<T>(
    config: IConfig, path: string, consume: (response: Response) => Promise<T>, data?: object, signal?: AbortSignal
): Promise<T> {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, {once: true});
    const timeout = setTimeout(abort, data ? 60000 : 120000);
    try {
        const headers = new Headers({Authorization: "Bearer " + config.base.token.trim()});
        if (data) headers.set("Content-Type", "application/json");
        const response = await fetch(serverUrl(config.base.host) + path, {
            method: data ? "POST" : "GET",
            headers,
            body: data ? JSON.stringify(data) : undefined,
            signal: controller.signal
        });
        if (response.status !== 200) {
            throw new Error("Blinko HTTP " + response.status + " " + path.split("?")[0]);
        }
        return await consume(response);
    } catch (error) {
        signal?.throwIfAborted();
        if (controller.signal.aborted) {
            throw new Error(tr("Blinko 请求超时", "Blinko request timed out"));
        }
        if (error instanceof SyntaxError) {
            throw new Error(tr("Blinko 返回格式错误", "Invalid Blinko response"));
        }
        throw error;
    } finally {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
    }
}
