<script lang="ts">
    import {showMessage} from "siyuan";
    import Panels from "@/components/libs/Panels.svelte";
    import Panel from "@/components/libs/Panel.svelte";
    import Item from "@/components/libs/Item.svelte";
    import {panelKey, PANELS} from "@/constants/components/panels";
    import {
        CHECK_SYNC_MEMOS_OPTIONS,
        MEMOS_SORT_OPTIONS,
        SYNC_PLAN_OPTIONS,
        TAG_FILTER_OPTIONS,
        syncPlanKey,
        tagFilterKey
    } from "@/constants/components/select";
    import {tr} from "@/i18n";
    import type {IConfig} from "@/types/config/default";
    import type PluginBlinkoSyncHelper from "@/index";
    import {pluginConfigData} from "@/index";
    import {checkAccessToken} from "@/main";

    export let plugin: PluginBlinkoSyncHelper;
    export let config: IConfig;
    export let notebooks: Notebook[];

    let checking = false;
    const pendingEdits = new Map<string, Promise<void>>();
    $: daily = config.base.syncPlan === syncPlanKey.dailyNotes;
    $: shared = config.base.syncPlan === syncPlanKey.sameDoc;
    $: needsTags = config.filter.tagFilterMode >= tagFilterKey.syncSpecTag;

    async function changed<S extends keyof IConfig, K extends keyof IConfig[S]>(section: S, key: K) {
        const field = section + "." + String(key);
        const value = config[section][key];
        const save = plugin.saveSetting(section, key, value);
        pendingEdits.set(field, save);
        try {
            await save;
        } catch (error) {
            // A later toggle may have chosen the same value as the failed edit.
            if (pendingEdits.get(field) === save && config[section][key] === value) {
                config[section][key] = pluginConfigData[section][key];
            }
            showMessage(error.message, 6000, "error");
        } finally {
            if (pendingEdits.get(field) === save) pendingEdits.delete(field);
        }
    }

    async function validateToken() {
        checking = true;
        try {
            await checkAccessToken({...config, base: {...config.base}});
        } finally {
            checking = false;
        }
    }
</script>

<Panels focus={panelKey.base} panels={PANELS} let:focus>
    <Panel display={focus === panelKey.base}>
        <Item title={tr("服务器地址", "Server URL")} block required
              text={tr("填写包含 http:// 或 https:// 的 Blinko 地址。", "Enter your Blinko URL including http:// or https://.")}>
            <input class="b3-text-field" type="url" required spellcheck="false"
                   placeholder="https://blinko.example.com" bind:value={config.base.host}
                   on:change={() => changed("base", "host")} />
        </Item>
        <Item title="Access Token" text={tr("在 Blinko 设置中获取。", "Copy the token from Blinko settings.")} block required>
            <input class="b3-text-field" type="password" autocomplete="off" spellcheck="false" required
                   bind:value={config.base.token} on:change={() => changed("base", "token")} />
        </Item>
        <Item title={tr("Access Token 校验", "Access Token check")}>
            <button type="button" class="b3-button b3-button--outline" disabled={checking} on:click={validateToken}>
                {checking ? tr("校验中…", "Checking…") : tr("校验", "Check")}
            </button>
        </Item>
        <Item title={tr("同步方案", "Save notes to")}>
            <select class="b3-select" bind:value={config.base.syncPlan} on:change={() => changed("base", "syncPlan")}>
                {#each SYNC_PLAN_OPTIONS as option}
                    <option value={option.key}>{option.text}</option>
                {/each}
            </select>
        </Item>
        <Item title={tr("同步笔记本", "Notebook")} required>
            <select class="b3-select" required bind:value={config.base.notebook} on:change={() => changed("base", "notebook")}>
                <option value="" disabled>{tr("请选择笔记本", "Choose a notebook")}</option>
                {#each notebooks as notebook (notebook.id)}
                    <option value={notebook.id}>{notebook.name}</option>
                {/each}
            </select>
        </Item>
        <Item title={daily ? tr("日记存放路径", "Daily note path") : tr("文档路径", "Document path")}
              text={daily ? tr("留空沿用笔记本的日记路径，也可填写思源日期模板。", "Use the notebook default or enter a SiYuan date template.")
                    : shared ? tr("所有笔记写入此文档。", "Save all notes in this document.")
                    : tr("新文档的上级路径。留空时保存在笔记本根目录。", "Parent path for new documents. Leave blank for the notebook root.")}
              required={shared}>
            <input class="b3-text-field" required={shared} placeholder={tr("以 / 开头", "Start with /")}
                   bind:value={config.base.docPath} on:change={() => changed("base", "docPath")} />
        </Item>
        {#if daily}
            <Item title={tr("是否使用模板", "Apply daily note template")}
                  text={tr("新建日记时套用笔记本设置中的模板。", "Use the notebook template for new daily notes.")}>
                <input class="b3-switch" type="checkbox" bind:checked={config.base.useTemplate}
                       on:change={() => changed("base", "useTemplate")} />
            </Item>
            <Item title={tr("日记目标标题", "Daily note heading")}
                  text={tr("精确匹配标题。留空或找不到时，追加到日记末尾。",
                           "Match the heading exactly. For a blank or missing heading, append to the end of the daily note.")}>
                <input class="b3-text-field" placeholder="Blinko" bind:value={config.base.dailyNoteHeading}
                       on:change={() => changed("base", "dailyNoteHeading")} />
            </Item>
        {/if}
        <Item title={tr("资源保存路径", "Attachment directory")}
              text={tr("填写以 assets/ 开头的相对路径。", "Use a relative path starting with assets/.")} required>
            <input class="b3-text-field" required placeholder="assets/blinko/resources"
                   bind:value={config.base.resourceSavePath} on:change={() => changed("base", "resourceSavePath")} />
        </Item>
        {#if daily || shared}
            <Item title={tr("数据排序", "Sort order")}
                  text={tr("按更新时间排列新导入的笔记。", "Sort incoming notes by modification time.")}>
                <select class="b3-select" bind:value={config.base.memosSort} on:change={() => changed("base", "memosSort")}>
                    {#each MEMOS_SORT_OPTIONS as option}
                        <option value={option.key}>{option.text}</option>
                    {/each}
                </select>
            </Item>
        {/if}
        <Item title={tr("检查可同步数据", "Check for new notes")}
              text={tr("启动思源时提醒有新笔记可同步。", "Show a notification at startup when updates are available.")}>
            <select class="b3-select" bind:value={config.base.checkSyncMemos} on:change={() => changed("base", "checkSyncMemos")}>
                {#each CHECK_SYNC_MEMOS_OPTIONS as option}
                    <option value={option.key}>{option.text}</option>
                {/each}
            </select>
        </Item>
    </Panel>

    <Panel display={focus === panelKey.advanced}>
        <Item title={tr("格式化标题时间", "Title time format")} required
              text={tr("默认格式为 YYYY-MM-DD HH:mm:ss。", "Defaults to YYYY-MM-DD HH:mm:ss.")}>
            <input class="b3-text-field" required bind:value={config.advanced.formatDataTime}
                   on:change={() => changed("advanced", "formatDataTime")} />
        </Item>
        <Item title={tr("同时显示创建时间", "Also show creation time")}
              text={tr("时间不同时，在修改时间前显示创建时间。", "Show creation time before modification time when they differ.")}>
            <input class="b3-switch" type="checkbox" bind:checked={config.advanced.showCreateTime}
                   on:change={() => changed("advanced", "showCreateTime")} />
        </Item>
        <Item title={tr("识别超链接", "Link plain URLs")}
              text={tr("将正文中的网址转换为可点击的链接。", "Make plain URLs in note text clickable.")}>
            <input class="b3-switch" type="checkbox" bind:checked={config.advanced.isHandleHref}
                   on:change={() => changed("advanced", "isHandleHref")} />
        </Item>
        <Item title={tr("识别双向链接", "Link document names")}
              text={tr("把 ((文档名)) 转换为思源文档引用。", "Convert ((document name)) to a SiYuan document reference.")}>
            <input class="b3-switch" type="checkbox" bind:checked={config.advanced.isHandleBacklinks}
                   on:change={() => changed("advanced", "isHandleBacklinks")} />
        </Item>
        <Item title={tr("优化视频样式", "Embed videos")}
              text={tr("将指定格式的视频显示为播放器。", "Show a player for selected video formats.")}>
            <input class="b3-switch" type="checkbox" bind:checked={config.advanced.isHandleVideo}
                   on:change={() => changed("advanced", "isHandleVideo")} />
        </Item>
        {#if config.advanced.isHandleVideo}
            <Item title={tr("需要优化的视频格式", "Video extensions")} required block
                  text={tr("多个扩展名用英文分号分隔。", "Separate extensions with semicolons.")}>
                <textarea class="b3-text-field" rows="2" placeholder="mp4;webm" required
                          bind:value={config.advanced.videoFormats} on:change={() => changed("advanced", "videoFormats")} />
            </Item>
        {/if}
        <Item title={tr("优化标签管理", "Group tags")}
              text={tr("为导入的标签添加统一的上级标签。", "Add a shared parent to imported tags.")}>
            <input class="b3-switch" type="checkbox" bind:checked={config.advanced.isSuperLabel}
                   on:change={() => changed("advanced", "isSuperLabel")} />
        </Item>
        {#if config.advanced.isSuperLabel}
            <Item title={tr("标签名称", "Parent tag")} required>
                <input class="b3-text-field" required placeholder="Blinko" bind:value={config.advanced.labelName}
                       on:change={() => changed("advanced", "labelName")} />
            </Item>
        {/if}
    </Panel>

    <Panel display={focus === panelKey.special}>
        <Item title={tr("上次同步时间", "Last sync time")}
              text={tr("成功同步后自动更新。可填写更早的时间以重新检查历史笔记。", "Updated after a successful sync. Enter an earlier date to check older notes again.")} required>
            <input class="b3-text-field" required placeholder="YYYY-MM-DD HH:mm:ss" bind:value={config.filter.lastSyncTime}
                   on:change={() => changed("filter", "lastSyncTime")} />
        </Item>
        <Item title={tr("标签过滤模式", "Tag filter")}>
            <select class="b3-select" bind:value={config.filter.tagFilterMode} on:change={() => changed("filter", "tagFilterMode")}>
                {#each TAG_FILTER_OPTIONS as option}
                    <option value={option.key}>{option.text}</option>
                {/each}
            </select>
        </Item>
        {#if needsTags}
            <Item title={tr("配置标签", "Tags")} block required
                  text={tr("填写 Blinko 的标签名，多个标签用英文分号分隔。", "Separate Blinko tag names with semicolons.")}>
                <textarea class="b3-text-field" rows="3" required placeholder="work;ideas" bind:value={config.filter.tagList}
                          on:change={() => changed("filter", "tagList")} />
            </Item>
        {/if}
    </Panel>

    <Panel display={focus === panelKey.debug}>
        <Item title={tr("调试模式", "Debug mode")} text={tr("在控制台中显示同步日志。", "Show sync activity in the console.")}>
            <input class="b3-switch" type="checkbox" bind:checked={config.debug.isDebug} on:change={() => changed("debug", "isDebug")} />
        </Item>
        {#if config.debug.isDebug}
            <Item title={tr("允许更新上次同步时间", "Update last sync time")}
                  text={tr("关闭后，调试时保留原来的同步进度。", "Turn off to preserve the previous sync position during debugging.")}>
                <input class="b3-switch" type="checkbox" bind:checked={config.debug.isAutoUpdateTime}
                       on:change={() => changed("debug", "isAutoUpdateTime")} />
            </Item>
        {/if}
    </Panel>
</Panels>
