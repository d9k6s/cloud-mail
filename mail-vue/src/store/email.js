import {folderList} from '@/request/folder.js'
import { defineStore } from 'pinia'

export const useEmailStore = defineStore('email', {
    state: () => ({
        mailChange: null,
        folders: [],
        foldersLoaded: false,
        folderScrolls: {},
        mailboxSearches: {},
        starScroll: null,
        trashScroll: null,
        emailScroll: null,
        contentData: {
            email: null,
            delType: null,
            showStar: true,
            showReply: true,
            showUnread: false
        },
        sendScroll: null,
        searchParams: {
            text: '',
            type: 'subject',
            startDate: '',
            endDate: '',
        },
    }),
    persist: {
        pick: ['contentData'],
    },
    actions: {
        mailboxSearch(key) {
            const searches = this.mailboxSearches
            const empty = {text: '', type: 'subject', startDate: '', endDate: ''}
            return {
                get searchParams() { return searches[key] ?? empty },
                setSearchParams(params) { searches[key] = params }
            }
        },
        async loadFolders() {
            const folders = await folderList()
            this.folders = folders
            this.foldersLoaded = true
        },
        setSearchParams(params) {
            this.searchParams = {
                ...this.searchParams,
                ...params,
            }
        },
        // 同一封邮件的摘要、详情和各列表分别缓存，切换星标或标为已读时一并更新。
        updateCachedEmail(emailId, changes) {
            if (this.contentData.email?.emailId === emailId) Object.assign(this.contentData.email, changes)
            const scrolls = [this.emailScroll, this.starScroll, this.sendScroll, this.trashScroll, ...Object.values(this.folderScrolls)]
            for (const scroll of scrolls) {
                const list = scroll?.emailList
                if (!list?.length) continue
                const item = list.find(e => e.emailId === emailId)
                if (item) Object.assign(item, changes)
            }
        },
    },
})
