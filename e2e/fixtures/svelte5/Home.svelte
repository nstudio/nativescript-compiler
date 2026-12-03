<page>
  <actionBar title="Svelte 5" />
  <stackLayout class="p-5">
    <label text="Svelte 5 Native" />
    <label text={`${count} taps`} />
    <button text="TAP" on:tap={() => count++} />
  </stackLayout>
</page>

<script lang="ts">
  let count = $state(0);
</script>
