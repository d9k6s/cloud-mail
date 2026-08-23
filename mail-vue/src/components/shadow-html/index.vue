<template>
  <div class="content-box">
    <iframe
      ref="contentFrame"
      class="content-html"
      :srcdoc="documentHtml"
      :style="{ height: `${contentHeight}px` }"
      sandbox="allow-same-origin"
      referrerpolicy="no-referrer"
      :title="$t('message')"
      @load="handleFrameLoad"
    />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps({
  html: {
    type: String,
    required: true
  }
})

const contentFrame = ref(null)
const contentHeight = ref(150)
let resizeObserver
let animationFrameId

const documentHtml = computed(() => `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline'; font-src https: data:; form-action 'none'; frame-src 'none'; base-uri 'none'">
<meta name="referrer" content="no-referrer">
<style>
html,body{margin:0;min-height:0;background:#fff;color:#13181d;font:14px/1.5 -apple-system,Inter,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;word-break:break-word}
html{overflow:hidden}body{box-sizing:border-box;padding:1px}img{max-width:100%;height:auto}table{max-width:100%}a{color:#0e70df}
</style></head><body>${props.html || ''}</body></html>`)

function cancelScheduledHeightSync() {
  if (animationFrameId) {
    cancelAnimationFrame(animationFrameId)
    animationFrameId = undefined
  }
}

function disconnectFrameObserver() {
  cancelScheduledHeightSync()
  resizeObserver?.disconnect()
  resizeObserver = undefined
}

function measureFrameHeight() {
  animationFrameId = undefined

  const body = contentFrame.value?.contentDocument?.body
  if (!body) return

  const nextHeight = Math.max(
    body.scrollHeight,
    body.offsetHeight,
    body.getBoundingClientRect().height
  )

  contentHeight.value = Math.max(1, Math.ceil(nextHeight))
}

function scheduleHeightSync() {
  cancelScheduledHeightSync()
  animationFrameId = requestAnimationFrame(measureFrameHeight)
}

function handleFrameLoad() {
  disconnectFrameObserver()

  // Scripts stay disabled; same-origin access is granted only so the parent can measure sanitized srcdoc content.
  const frameDocument = contentFrame.value?.contentDocument
  if (!frameDocument?.body) return

  scheduleHeightSync()

  resizeObserver = new ResizeObserver(scheduleHeightSync)
  resizeObserver.observe(frameDocument.body)

  frameDocument.fonts?.ready.then(scheduleHeightSync).catch(() => {})
  for (const image of frameDocument.images) {
    if (!image.complete) {
      image.addEventListener('load', scheduleHeightSync, { once: true })
      image.addEventListener('error', scheduleHeightSync, { once: true })
    }
  }
}

watch(() => props.html, () => {
  disconnectFrameObserver()
  contentHeight.value = 150
})

onBeforeUnmount(disconnectFrameObserver)
</script>

<style scoped>
.content-box {
  width: 100%;
  height: auto;
  overflow: hidden;
  font-family: -apple-system, Inter, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji";
}

.content-html {
  display: block;
  border: 0;
  width: 100%;
  overflow: hidden;
}
</style>
