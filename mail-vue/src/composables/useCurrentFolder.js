import {computed} from 'vue'
import {useRoute} from 'vue-router'
import {useEmailStore} from '@/store/email.js'
import {useI18n} from 'vue-i18n'

export const quarantine = [
    {folderId: -1, key: 'spam'},
    {folderId: -2, key: 'fraud'}
]

// 浏览器会把单独的 . 和 .. 当作相对路径，给它们和以 ~ 开头的名称加转义前缀。
function folderParam(name) {
    return name === '.' || name === '..' || name.startsWith('~') ? '~' + name : name
}

export function folderRoute(name) {
    return {name: 'folder', params: {folderName: folderParam(name)}}
}

export function useCurrentFolder() {
    const route = useRoute()
    const store = useEmailStore()
    const {t} = useI18n()
    return computed(() => {
        if (route.name !== 'folder') return
        const special = quarantine.find(item => '~' + item.key === route.params.folderName)
        if (special) return {...special, name: t('screen.' + special.key)}
        return store.folders.find(item => folderParam(item.name) === route.params.folderName)
    })
}
