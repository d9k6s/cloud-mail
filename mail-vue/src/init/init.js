import {useUserStore} from "@/store/user.js";
import {useSettingStore} from "@/store/setting.js";
import {useAccountStore} from "@/store/account.js";
import {useEmailStore} from '@/store/email.js'
import {loginUserInfo} from "@/request/my.js";
import {permsToRouter} from "@/perm/perm.js";
import router from "@/router";
import {websiteConfig} from "@/request/setting.js";
import i18n from "@/i18n/index.js";
import {loginSession} from "@/request/login.js";
import {detectBrowserLocale, normalizeLocale} from "@/i18n/locale.js";

export async function init() {
    document.title = '\u200B'

    const settingStore = useSettingStore();

    localStorage.removeItem('token')
    settingStore.lang = normalizeLocale(settingStore.lang) || detectBrowserLocale()

    i18n.global.locale.value = settingStore.lang

    const [setting, user] = await Promise.all([
        websiteConfig(),
        loginSession({noMsg: true}).catch(() => null)
    ])
    settingStore.settings = setting
    settingStore.domainList = setting.domainList
    document.title = setting.title
    if (user) await initUser(user)
}

export async function initUser(sessionUser) {
    const emailStore = useEmailStore()
    const accountStore = useAccountStore()
    emailStore.folders = []
    emailStore.foldersLoaded = false
    const [user] = await Promise.all([
        sessionUser || loginUserInfo(),
        emailStore.loadFolders().catch(error => console.error(error))
    ])
    accountStore.currentAccountId = user.account.accountId
    accountStore.currentAccount = user.account
    useUserStore().user = user
    for (const route of permsToRouter(user.permKeys)) {
        router.addRoute('layout', route)
    }
}
