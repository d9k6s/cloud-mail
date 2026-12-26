<template>
  <emailScroll type="trash" ref="scroll"
               :highlight-text="search.searchParams.text"
               :get-email-list="getEmailList"
               :email-delete="trashDelete"
               :star-add="starAdd"
               :star-cancel="starCancel"
               :email-read="emailRead"
               show-unread
               :show-account-icon="false"
               actionLeft="4px"
               @jump="jumpContent" />
</template>

<script setup>
import emailScroll from '@/components/email-scroll/index.vue'
import {onMounted, ref, watch} from 'vue'
import {emailList, emailRead, trashDelete} from '@/request/email.js'
import {starAdd, starCancel} from '@/request/star.js'
import {useEmailStore} from '@/store/email.js'
import {useAccountStore} from '@/store/account.js'
import router from '@/router/index.js'

defineOptions({ name: 'trash' })

const emailStore = useEmailStore()
const accountStore = useAccountStore()
const scroll = ref(null)
const search = emailStore.mailboxSearch('trash')
watch([() => search.searchParams, () => accountStore.currentAccountId,
  () => accountStore.currentAccount.allReceive], () => scroll.value?.refreshList())

onMounted(() => {
  emailStore.trashScroll = scroll
})

function getEmailList(emailId, size, createTime) {
  const params = search.searchParams
  const accountId = accountStore.currentAccountId
  const allReceive = accountStore.currentAccount.allReceive
  return emailList({folder: 'trash', accountId, allReceive, emailId, size, createTime}, params)
}

// 详情页根据来源提供恢复操作，并在回收站内同步星标。
function jumpContent(email) {
  emailStore.contentData = {
    email,
    delType: 'trash',
    showStar: true,
    showReply: false,
    showUnread: true
  }
  router.push({name: 'content', params: {mailbox: 'trash'}})
}
</script>
