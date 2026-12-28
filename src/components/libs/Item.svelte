<script lang="ts">
    export let title: string;
    export let text = "";
    export let required = false;
    export let block = false;
</script>

<label class="b3-label blinko-field" class:blinko-field--block={block}>
    <span class="blinko-field__caption">
        <span>{title}</span>
        {#if required}
            <span aria-hidden="true" class="blinko-required">*</span>
        {/if}
        {#if text}
            <span class="b3-label__text">{text}</span>
        {/if}
    </span>
    <slot />
</label>
