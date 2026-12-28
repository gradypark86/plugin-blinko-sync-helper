import type {IBlinkoNote} from "@/types/blinko";
import type {IConfig} from "@/types/config/default";
import type {SyncNote} from "@/types/plugin";
import {DataHandleBlinko} from "./data-handle";
import {DataSaveBlinko} from "./data-save";

export class PluginBlinko {
    static async run(notes: IBlinkoNote[], config: IConfig, source: string, signal?: AbortSignal) {
        const handler = new DataHandleBlinko(config, source, signal);
        const items: SyncNote[] = [];
        for (const note of notes) {
            signal?.throwIfAborted();
            items.push(await handler.convert(note));
        }
        signal?.throwIfAborted();
        return DataSaveBlinko.run(items, config, source, signal);
    }
}
