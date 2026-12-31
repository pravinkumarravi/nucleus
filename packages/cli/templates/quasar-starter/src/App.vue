<template>
  <q-layout view="lHh Lpr lFf">
    <q-header elevated class="bg-primary text-white">
      <q-toolbar>
        <q-toolbar-title>Nucleus + Quasar</q-toolbar-title>
        <q-badge color="secondary" label="v0.1.0" />
      </q-toolbar>
    </q-header>

    <q-page-container>
      <q-page class="q-pa-lg flex flex-center">
        <q-card style="max-width: 520px; width: 100%">
          <q-card-section>
            <div class="text-h6">Welcome to Nucleus</div>
            <div class="text-subtitle2 text-grey-7">
              QuickJS-ng + libuv + WebView + Quasar 3
            </div>
          </q-card-section>
          <q-card-section>
            <q-btn
              color="primary"
              label="Counter"
              @click="count += 1"
            />
            <span class="q-ml-md">Clicked {{ count }} times</span>
          </q-card-section>
        </q-card>
      </q-page>
    </q-page-container>
  </q-layout>
</template>

<script setup>
import { ref } from "vue";

const count = ref(0);
</script>
