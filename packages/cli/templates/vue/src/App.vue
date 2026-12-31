<template>
  <main style="padding: 24px; font-family: sans-serif">
    <h1>__APP_NAME__ (Nucleus + Vue)</h1>
    <button @click="count += 1">Count: {{ count }}</button>
  </main>
</template>

<script setup>
import { ref } from "vue";
const count = ref(0);
</script>
