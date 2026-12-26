<template>
  <div class="mail-settings">
    <div v-if="loading" class="state"><Loading /></div>
    <div v-else-if="!data" class="state">
      <el-button @click="load">{{ t('screen.retry') }}</el-button>
    </div>
    <el-form v-else :disabled="!canEdit || saving" @submit.prevent="save">
      <section>
        <h2>{{ t('screen.title') }}</h2>
        <el-radio-group v-model="data.config.mode" :aria-label="t('screen.title')" size="small">
          <el-radio-button v-for="mode in ['off', 'observe', 'filter']" :key="mode" :value="mode">
            {{ t('screen.' + mode) }}
          </el-radio-button>
        </el-radio-group>
        <p>{{ t('screen.note') }}</p>
        <div v-for="key in ['spam', 'fraud']" :key="key" class="row">
          <el-checkbox v-model="data.config[key]">{{ t('screen.' + key) }}</el-checkbox>
          <label>
            {{ t('screen.threshold') }}
            <el-input-number v-model="data.config[key + 'Threshold']" :min="25" :max="100"
                             :precision="0" size="small" :aria-label="t('screen.' + key) + ' ' + t('screen.threshold')" />
          </label>
        </div>
      </section>
      <section>
        <h2>{{ t('screen.feeds') }}</h2>
        <p>{{ t('screen.feedNote') }}</p>
        <div v-for="key in ['tw165', 'phishDestroy']" :key="key" class="row">
          <el-checkbox v-model="data.config[key]">{{ t('screen.' + key) }}</el-checkbox>
          <div class="feed-status">
            <span v-if="!data.config[key]">{{ t('disabled') }}</span>
            <span v-else-if="data.config.mode === 'off' || !data.config.fraud">{{ t('screen.paused') }}</span>
            <span v-else-if="!data.feeds[key]">{{ t('screen.noFeed') }}</span>
            <template v-else>
              <strong v-if="data.feeds[key].stale">{{ t('screen.stale') }}</strong>
              {{ t('screen.feedInfo', {
                count: data.feeds[key].count.toLocaleString(locale),
                time: new Date(data.feeds[key].updated).toLocaleString(locale)
              }) }}
            </template>
          </div>
        </div>
      </section>
      <section>
        <h2>{{ t('screen.advanced') }}</h2>
        <el-checkbox v-model="data.config.learning">{{ t('screen.model') }}</el-checkbox>
        <p>{{ t('screen.learning') }}</p>
        <el-checkbox v-model="data.config.ai">{{ t('screen.aiTitle') }}</el-checkbox>
        <p>{{ t('screen.ai') }}</p>
      </section>
      <section>
        <h2>{{ t('screen.stats') }}</h2>
        <p v-if="!data.stats.length">{{ t('screen.noStats') }}</p>
        <div v-for="row in data.stats" :key="row.verdict" class="row">
          <span>{{ t('screen.' + row.verdict) }}</span>
          <strong>{{ row.total }}</strong>
        </div>
      </section>
      <el-button v-if="canEdit" type="primary" native-type="submit" :loading="saving"
                 :disabled="!validThresholds">{{ t('save') }}</el-button>
    </el-form>
  </div>
</template>

<script setup>
import {computed, onMounted, ref} from 'vue'
import {useI18n} from 'vue-i18n'
import {hasPerm} from '@/perm/perm.js'
import http from '@/axios/index.js'
import Loading from '@/components/loading/index.vue'

const {t, locale} = useI18n()
const canEdit = computed(() => hasPerm('setting:set'))
const loading = ref(true)
const saving = ref(false)
const data = ref(null)
const validThresholds = computed(() => ['spamThreshold', 'fraudThreshold'].every(key => {
  const value = data.value?.config[key]
  return Number.isInteger(value) && value >= 25 && value <= 100
}))

async function load() {
  loading.value = true
  try {
    data.value = await http.get('/setting/query/security')
  } catch {
    data.value = null
  } finally {
    loading.value = false
  }
}

async function save() {
  if (!canEdit.value || saving.value || !validThresholds.value) return
  saving.value = true
  try {
    await http.put('/setting/set/security', data.value.config)
    ElMessage.success(t('saveSuccessMsg'))
  } catch {
    return
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.mail-settings {
  min-width: 0;
  overflow: auto;
  padding: clamp(12px, 3vw, 20px);
  background: var(--settings-page-background);
}
.state {
  display: grid;
  place-items: center;
  height: 100%;
}
.el-form {
  max-width: 900px;
  margin: auto;
  display: grid;
  gap: 12px;
}
section {
  min-width: 0;
  padding: 12px 16px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background: var(--el-bg-color);
}
h2 {
  margin-bottom: 8px;
  font-size: 15px;
}
p, .feed-status, label {
  color: var(--el-text-color-regular);
  font-size: 13px;
  line-height: 1.6;
}
p {
  margin: 6px 0;
}
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 12px;
  padding: 6px 0;
}
.row + .row {
  border-top: 1px solid var(--el-border-color-lighter);
}
.feed-status strong {
  color: var(--el-color-warning);
  margin-right: 8px;
}
.el-button {
  justify-self: end;
}
</style>
