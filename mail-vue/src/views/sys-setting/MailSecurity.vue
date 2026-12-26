<template>
  <div class="setting-item">
    <span>{{ $t('screen.title') }}</span>
    <el-button size="small" type="primary" @click="open">{{ $t('screen.title') }}</el-button>
    <el-dialog v-model="visible" append-to-body :title="$t('screen.title')" width="min(520px,95vw)">
      <el-form v-if="data" label-position="top">
        <el-radio-group v-model="data.config.mode">
          <el-radio-button v-for="mode in ['off','observe','filter']" :key="mode" :value="mode">
            {{ $t('screen.' + mode) }}
          </el-radio-button>
        </el-radio-group>
        <p>{{ $t('screen.note') }}</p>
        <div v-for="key in ['spam','fraud']" :key="key">
          <el-checkbox v-model="data.config[key]">{{ $t('screen.' + key) }}</el-checkbox>
          <el-input-number v-model="data.config[key + 'Threshold']" :min="25" :max="100" size="small" />
        </div>
        <div v-for="key in ['tw165','phishDestroy']" :key="key">
          <el-checkbox v-model="data.config[key]">{{ key }}</el-checkbox>
          {{ data.feeds[key]?.count || 0 }}
          {{ data.feeds[key] ? new Date(data.feeds[key].updated).toLocaleString() : '' }}
          <strong v-if="!data.feeds[key] || data.feeds[key].stale">{{ $t('screen.unknown') }}</strong>
        </div>
        <el-checkbox v-model="data.config.learning">{{ $t('screen.model') }}</el-checkbox>
        <p>{{ $t('screen.learning') }}</p>
        <el-checkbox v-model="data.config.ai">Workers AI</el-checkbox>
        <p>{{ $t('screen.ai') }}</p>
        <p>{{ $t('screen.stats') }}</p>
        <span v-for="row in data.stats" :key="row.verdict">{{ $t('screen.' + row.verdict) }}: {{ row.total }}　</span>
      </el-form>
      <template #footer>
        <el-button v-perm="'setting:set'" type="primary" :loading="saving" @click="save">{{ $t('save') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import {ref} from 'vue'
import http from '@/axios/index.js'

const visible = ref(false)
const saving = ref(false)
const data = ref(null)

async function open() {
  data.value = await http.get('/setting/query/security')
  visible.value = true
}

async function save() {
  saving.value = true
  try {
    await http.put('/setting/set/security', data.value.config)
    visible.value = false
  } finally {
    saving.value = false
  }
}
</script>
