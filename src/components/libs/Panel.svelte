<script lang="ts">
    export let display: boolean;
</script>

<div class="blinko-tab" hidden={!display}>
    <slot/>
</div>
