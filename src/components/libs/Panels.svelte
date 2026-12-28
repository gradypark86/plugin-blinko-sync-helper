<!-- 面板组 -->

<script lang="ts">
    import type {ITab, TabKey} from "@/types/components/tab";

    export let panels: ITab[]; // 面板标签列表
    export let focus: TabKey; // 当前选中的面板的 key
</script>

<div class="fn__flex-1 fn__flex config__panel">
    <!-- 面板标签列表 -->
    <ul class="b3-tab-bar b3-list b3-list--background">
        {#each panels as panel (panel.key)}
            <li data-name={panel.text}>
                <button type="button" class="b3-list-item" class:b3-list-item--focus={panel.key === focus}
                        aria-pressed={panel.key === focus} on:click={() => focus = panel.key}>
                    <svg class="b3-list-item__graphic" aria-hidden="true"><use xlink:href={panel.icon} /></svg>
                    <span class="b3-list-item__text">{panel.text}</span>
                </button>
            </li>
        {/each}
    </ul>

    <!-- 面板主体 -->
    <div class="config__tab-wrap">
        <slot {focus} />
    </div>
</div>
