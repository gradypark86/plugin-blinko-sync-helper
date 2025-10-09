import {PluginBlinko} from "@/controllers/plugin/blinko";


export class PluginMaster {
    static async runSync() {
        // 已移除 Memos 支持,直接使用 Blinko
        await PluginBlinko.run();
    }
}
