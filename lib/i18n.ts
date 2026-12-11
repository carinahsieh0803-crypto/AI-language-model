"use client";

import { useEffect, useSyncExternalStore } from "react";

/**
 * 全站中 / 英文切換。
 * 放到專案的 lib/i18n.ts（page.tsx 以 "@/lib/i18n" 匯入）。
 * 其他元件（LogoutButton、ThemeToggle、McpHubView…）也可以直接
 *   const { t } = useLanguage();
 * 來使用同一份字典，語言會同步切換。
 */

export type Lang = "zh" | "en";

const STORAGE_KEY = "riri-language";

const zh = {
  // 導覽 / 品牌
  "brand.home": "Room of Requirement 首頁",
  "brand.sub": "萬 應 室",
  "workspace": "工作空間",
  "nav.main": "主要導覽",
  "nav.personal": "個人行事曆",
  "nav.group": "小組模式",
  "nav.mcp": "MCP 工具中心",
  "lang.switch": "語言",

  // 側邊欄
  "side.myCategories": "我的類別",
  "side.addCategory": "新增類別",
  "side.editCategory": "編輯類別 {name}",
  "side.editCategoryHint": "改名、換色或刪除",
  "side.myGroups": "我的小組",
  "side.createGroup": "建立小組",
  "side.noGroups": "尚未加入任何小組",
  "side.joinByLink": "用連結加入小組",
  "side.tip": "你需要的，萬應室都會為你準備。",
  "side.role": "個人規劃者",
  "side.defaultUser": "使用者",

  // 頂部列
  "topbar.demo": "展示模式",
  "topbar.search": "搜尋",
  "topbar.notifications": "通知",
  "topbar.profile": "個人設定",
  "group.fallback": "小組模式",

  // 頁首
  "page.myCalendar": "我的行事曆",
  "eyebrow.group": "一起安排，剛剛好的相聚",
  "eyebrow.personal": "當你需要時，門就會出現",
  "desc.mcp": "管理外部 HTTP / SSE MCP Server 與 Gemini API 金鑰，讓 AI 管家動態呼叫跨平台工具。",
  "desc.group": "成員的個人行程只顯示色塊與「忙碌中」。",
  "desc.personal": "早安，{name}。準備好迎接充實的一週了嗎？",
  "btn.copyInvite": "複製邀請連結",
  "btn.addEvent": "新增行程",

  // 行事曆
  "cal.view": "行事曆檢視",
  "cal.week": "週",
  "cal.month": "月",
  "cal.today": "今天",
  "cal.prevWeek": "上一週",
  "cal.prevMonth": "上個月",
  "cal.nextWeek": "下一週",
  "cal.nextMonth": "下個月",
  "cal.commonSlots": "檢視共同空檔",
  "cal.showFilter": "顯示篩選器",
  "cal.filterHint": "可使用左側類別篩選行程",
  "cal.weekGrid": "週行事曆",
  "cal.monthGrid": "月行事曆",
  "cal.more": "另有 {n} 個行程",
  "cal.total": "共 {n} 個行程",
  "cal.tz": "所有時間皆為台北時間",
  "cal.busyOf": "{name}：忙碌中",
  "cal.privacyToast": "為保護隱私，不會顯示這段行程的詳細資訊",
  "hidden.restore": "恢復顯示已隱藏的小組行程（{n}）",
  "upcoming.title": "接下來",
  "upcoming.sub": "本週值得期待的時刻",

  // 類別名稱（僅顯示用，資料庫內容不變）
  "cat.study": "學習",
  "cat.work": "工作",
  "cat.fun": "娛樂",
  "cat.sport": "運動",
  "cat.groupEvent": "小組行程",
  "cat.busy": "忙碌中",

  // 小組
  "privacy.title": "隱私保護已開啟",
  "privacy.body": "成員的私人行程只會顯示為「忙碌中」",
  "privacy.more": "了解更多",
  "privacy.moreToast": "小組成員的私人行程不會分享標題與類別",
  "empty.title": "還沒有加入小組",
  "empty.body": "建立小組後，就能和朋友共享行程並尋找共同空檔。",
  "members.label": "小組成員",
  "members.me": "（我）",
  "members.fallback": "成員",
  "members.shareAria": "我的忙碌時間分享設定",
  "members.share": "分享我的忙碌時間",
  "members.on": "已開啟",
  "members.off": "已關閉",
  "members.myColor": "我的顏色",
  "members.myColorAria": "我的顏色 {color}",

  // AI 管家
  "ai.persona": "人設",
  "ai.clear": "清除",
  "ai.close": "關閉 AI 管家",
  "ai.strict": "{tone}・嚴格 {n}/5",
  "ai.modeBar": "讀書排程模式",
  "ai.greet": "嗨，{name}！",
  "ai.intro": "我是{persona}，想安排什麼？",
  "ai.welcomeBody": "支援 MCP 工具排程與考試倒數讀書計畫（{mode}），確認後才會寫入行事曆並鎖定讀書時段。",
  "ai.periodTitle": "時段怎麼算：",
  "ai.periodTail": "。沒指定時段時，優先排 08:00 以後。",
  "ai.placeholder": "輸入你想安排的事情…",
  "ai.promptLabel": "輸入排程需求",
  "ai.newline": "Shift + Enter 換行",
  "ai.send": "送出訊息",
  "ai.disclaimer": "AI 提案僅供參考，確認後才會加入行事曆",
  "ai.fab": "AI 管家",
  "ai.tryAsking": "試試這樣問",
  "ai.s1.label": "12/18 考作業系統（8 章讀書計畫）",
  "ai.s1.prompt": "我 12/18 要考作業系統，總共有 8 章，幫我安排讀書計畫。",
  "ai.s2.label": "安排本週學習與休息",
  "ai.s2.prompt": "幫我下週三下午排 2 小時複習微積分，晚上排 1 小時打電動",
  "ai.s3.label": "幫我找一段讀書時間",
  "ai.s3.prompt": "幫我找一個下週三下午的時間，安排兩小時讀書",
  "ai.groupFirst": "請先選擇或建立小組，我才能協調成員的共同空檔。",
  "ai.noSlots": "{period}找不到至少 {h} 小時的空檔。",
  "ai.noSlotsGroup": "{period}找不到至少 {h} 小時的小組共同空檔。",
  "ai.slotsPersonal": "你{period}至少 {h} 小時的空檔：{slots}{more}。",
  "ai.slotsGroup": "「{group}」你與已開啟分享的成員{period}至少 {h} 小時的空檔：{slots}{more}。",
  "ai.slotsMore": "，另有 {n} 個時段",
  "list.sep": "、",

  // 提案卡
  "proposal.title": "排程提案",
  "proposal.cancelAria": "取消提案",
  "proposal.note": "確認前不會新增行程；送出前會再次檢查時間衝突",
  "proposal.titleAria": "提案標題",
  "proposal.locked": "🔒 鎖定",
  "proposal.dateAria": "提案日期",
  "proposal.categoryAria": "提案類別",
  "proposal.startAria": "提案開始時間",
  "proposal.endAria": "提案結束時間",
  "proposal.conflict": "時段有衝突或已過去",
  "proposal.ok": "目前無時間衝突",
  "proposal.cancel": "取消",
  "proposal.another": "換一個時段",
  "proposal.confirm": "確認排程",
  "delete.title": "要刪除哪一個？",
  "delete.cancelAria": "取消刪除",
  "delete.group": "小組「{name}」",
  "delete.hideForMe": "只對我隱藏",
  "delete.everyone": "刪除（所有人）",
  "delete.one": "刪除",

  // 共用
  "common.cancel": "取消",
  "common.close": "關閉",
  "common.unknownError": "未知錯誤",
  "common.noDeletePerm": "沒有刪除權限",
  "common.noEditPerm": "沒有修改權限",
  "common.onlyCreatorDelete": "只有建立行程的人或小組建立者可以刪除",
  "common.noData": "資料庫沒有回傳資料",
  "common.countMismatch": "資料筆數不符",
  "common.me": "我",
  "common.connectFail": "連線失敗",

  // 視窗
  "modal.event.eyebrow": "留一段時間給自己",
  "modal.category.eyebrow": "整理你的生活節奏",
  "modal.persona.eyebrow": "打造專屬時間夥伴",
  "modal.group.eyebrow": "把朋友聚在一起",
  "modal.event.new": "新增行程",
  "modal.event.edit": "編輯行程",
  "modal.category.new": "新增類別",
  "modal.category.edit": "編輯類別",
  "modal.persona.title": "自訂 AI 管家人設",
  "modal.join.title": "加入小組",
  "modal.group.title": "建立小組",
  "form.eventTitle": "行程標題",
  "form.eventTitlePh": "例如：準備設計提案",
  "form.category": "類別",
  "form.date": "日期",
  "form.start": "開始時間",
  "form.end": "結束時間",
  "form.timeNote": "可安排 06:00 到 24:00；結束時間填 00:00（上午 12:00）代表晚上 12 點。",
  "form.deleteEvent": "刪除行程",
  "form.saveEvent": "儲存行程",
  "form.categoryName": "類別名稱",
  "form.categoryNamePh": "例如：運動、社團",
  "form.pickColor": "選擇代表色彩",
  "form.pickColorAria": "選擇色彩 {color}",
  "form.deleteCategory": "刪除類別",
  "form.saveCategory": "儲存類別",
  "form.joinDesc": "請朋友在他的小組按「複製邀請連結」，再貼到這裡。",
  "form.inviteLink": "邀請連結",
  "form.inviteLinkPh": "貼上邀請連結",
  "form.join": "加入小組",
  "form.butlerName": "管家名稱",
  "form.butlerNamePh": "例如：萬應室管家",
  "form.tone": "語氣風格",
  "form.catchphrase": "口頭禪",
  "form.catchphrasePh": "例如：需要什麼，就會出現！",
  "form.strictness": "嚴格程度（{n} / 5）",
  "form.savePersona": "儲存人設",
  "form.groupDesc": "建立小組後就能和朋友共享行程，一起找到適合大家的時間。",
  "form.groupName": "小組名稱",
  "form.groupNamePh": "例如：週末登山夥伴",
  "form.groupHint": "最多 {n} 個字；建立後可按「複製邀請連結」邀請朋友。",
  "form.createGroup": "建立小組",

  // 提示訊息
  "toast.sessionExpired": "登入狀態失效，請重新登入",
  "toast.loadCategoriesFail": "讀取類別失敗：{msg}",
  "toast.loadEventsFail": "讀取行程失敗：{msg}",
  "toast.joinFail": "加入小組失敗：{msg}",
  "toast.joined": "已成功加入小組",
  "toast.loadGroupEventsFail": "讀取小組行程失敗：{msg}",
  "toast.loadGroupsFail": "讀取小組失敗：{msg}",
  "toast.loadBusyFail": "讀取成員忙碌時段失敗：{msg}",
  "confirm.deleteEvent": "確定要刪除這個行程嗎？",
  "toast.deleteFail": "刪除失敗：{msg}",
  "toast.eventDeleted": "行程已刪除",
  "toast.keepOneCategory": "至少要保留一個類別",
  "confirm.deleteCategory": "刪除「{name}」？原本的行程會移到「{fallback}」。",
  "toast.categoryDeleted": "類別已刪除",
  "toast.needTitle": "請輸入標題",
  "toast.endAfterStart": "結束時間必須晚於開始時間",
  "toast.earliestStart": "開始時間最早是早上 06:00",
  "toast.noPast": "不能安排已經過去的日期或時間",
  "toast.slotTaken": "這個時段已有行程，請調整時間",
  "toast.loginToAddEvent": "請先登入再新增行程",
  "toast.pickGroup": "請先選擇小組",
  "toast.saveFail": "儲存失敗：{msg}",
  "toast.groupEventSaved": "小組行程已儲存",
  "toast.categoryNotFound": "找不到行程類別，請重新選擇",
  "confirm.lockedEdit": "這個讀書時段已鎖定，確定要修改嗎？",
  "toast.editFail": "修改失敗：{msg}",
  "toast.eventEdited": "行程已修改",
  "toast.eventSaved": "行程已成功儲存到資料庫",
  "toast.needCategoryName": "請輸入類別名稱",
  "toast.categoryExists": "類別名稱已存在",
  "toast.loginToAddCategory": "請先登入再新增類別",
  "toast.categoryEdited": "類別已修改",
  "toast.addCategoryFail": "新增類別失敗：{msg}",
  "toast.categorySaved": "新類別已儲存到資料庫",
  "toast.loginToCreateGroup": "請先登入再建立小組",
  "toast.createGroupFail": "建立小組失敗：{msg}",
  "toast.memberAddFail": "小組已建立，但加入成員失敗：{msg}",
  "toast.groupSaved": "小組已儲存到資料庫",
  "toast.mcpSaved": "已儲存 MCP Server「{name}」",
  "toast.mcpDeleted": "已刪除外部 MCP Server",
  "toast.noOtherSlots": "這個條件下沒有其他時段了，可以直接修改提案的日期或時間",
  "toast.checkTime": "請確認日期與時間（06:00–24:00）",
  "toast.conflict": "這個時段有衝突或已經過去，請修改時間或換一個時段",
  "toast.loginToSaveAi": "請先登入才能儲存 AI 排程",
  "toast.groupPlanFail": "小組排程儲存失敗：{msg}",
  "toast.groupPlanSaved": "小組排程已儲存",
  "toast.aiPlanFail": "AI 排程儲存失敗：{msg}",
  "toast.studySaved": "讀書計畫已儲存並鎖定時段",
  "toast.aiPlanSaved": "AI 排程已成功儲存到資料庫",
  "toast.pasteInvite": "請貼上完整的邀請連結",
  "toast.hiddenForMe": "已從你的個人行事曆隱藏，小組裡仍然保留",
  "confirm.deleteItem": "確定要刪除「{title}」（{when}）嗎？{warning}",
  "confirm.lockedWarn": "\n這是已鎖定的讀書時段，刪除前請再次確認。",
  "confirm.groupWarn": "\n這是小組行程，刪除後所有成員都看不到。",
  "toast.itemDeleted": "已刪除「{title}」",
  "confirm.clearChat": "確定要清除聊天紀錄嗎？行事曆上的行程不會被刪除。",
  "toast.personaUpdated": "已更新「{name}」的人設",
  "toast.colorFail": "儲存顏色失敗：{msg}",
  "toast.colorUpdated": "你的顏色已更新",
  "toast.sharingFail": "更新忙碌時間分享失敗：{msg}",
  "toast.sharingOn": "已開啟這個小組的忙碌時間分享",
  "toast.sharingOff": "已關閉這個小組的忙碌時間分享",
  "toast.inviteFail": "產生邀請連結失敗：{msg}",
  "toast.inviteCopied": "邀請連結已複製，傳給朋友就能加入",
  "prompt.copyInvite": "請手動複製邀請連結",
} as const;

export type TranslationKey = keyof typeof zh;

const en: Record<TranslationKey, string> = {
  "brand.home": "Room of Requirement home",
  "brand.sub": "Magical Planner",
  "workspace": "Workspace",
  "nav.main": "Main navigation",
  "nav.personal": "Personal Calendar",
  "nav.group": "Groups",
  "nav.mcp": "MCP Hub",
  "lang.switch": "Language",

  "side.myCategories": "My Categories",
  "side.addCategory": "New Category",
  "side.editCategory": "Edit category {name}",
  "side.editCategoryHint": "Rename, recolor or delete",
  "side.myGroups": "My Groups",
  "side.createGroup": "Create Group",
  "side.noGroups": "You haven't joined any group yet",
  "side.joinByLink": "Join via Link",
  "side.tip": "Whatever you need, the Room of Requirement will provide.",
  "side.role": "Personal Planner",
  "side.defaultUser": "User",

  "topbar.demo": "Demo Mode",
  "topbar.search": "Search",
  "topbar.notifications": "Notifications",
  "topbar.profile": "Profile settings",
  "group.fallback": "Groups",

  "page.myCalendar": "My Calendar",
  "eyebrow.group": "Plan together, meet just right",
  "eyebrow.personal": "When you need it, the door appears",
  "desc.mcp": "Manage external HTTP / SSE MCP servers and your Gemini API key so the AI butler can call cross-platform tools on demand.",
  "desc.group": "Members' personal events appear only as color blocks marked \"Busy\".",
  "desc.personal": "Good morning, {name}. Ready for a fulfilling week?",
  "btn.copyInvite": "Copy Invite Link",
  "btn.addEvent": "Add Event",

  "cal.view": "Calendar view",
  "cal.week": "Week",
  "cal.month": "Month",
  "cal.today": "Today",
  "cal.prevWeek": "Previous week",
  "cal.prevMonth": "Previous month",
  "cal.nextWeek": "Next week",
  "cal.nextMonth": "Next month",
  "cal.commonSlots": "Common Availability",
  "cal.showFilter": "Show filters",
  "cal.filterHint": "Use the categories on the left to filter events",
  "cal.weekGrid": "Weekly calendar",
  "cal.monthGrid": "Monthly calendar",
  "cal.more": "{n} more",
  "cal.total": "{n} events",
  "cal.tz": "All times shown in Taipei time",
  "cal.busyOf": "{name}: Busy",
  "cal.privacyToast": "Details are hidden to protect privacy",
  "hidden.restore": "Show hidden group events ({n})",
  "upcoming.title": "Upcoming",
  "upcoming.sub": "Moments to look forward to this week",

  "cat.study": "Study",
  "cat.work": "Work",
  "cat.fun": "Leisure",
  "cat.sport": "Fitness",
  "cat.groupEvent": "Group Event",
  "cat.busy": "Busy",

  "privacy.title": "Privacy protection on",
  "privacy.body": "Members' private events appear only as \"Busy\"",
  "privacy.more": "Learn more",
  "privacy.moreToast": "Titles and categories of private events are never shared",
  "empty.title": "No group yet",
  "empty.body": "Create a group to share schedules with friends and find common free time.",
  "members.label": "Members",
  "members.me": " (me)",
  "members.fallback": "Member",
  "members.shareAria": "My busy-time sharing setting",
  "members.share": "Share my busy time",
  "members.on": "On",
  "members.off": "Off",
  "members.myColor": "My color",
  "members.myColorAria": "My color {color}",

  "ai.persona": "Persona",
  "ai.clear": "Clear",
  "ai.close": "Close AI butler",
  "ai.strict": "{tone} · Strictness {n}/5",
  "ai.modeBar": "Study planning mode",
  "ai.greet": "Hi, {name}!",
  "ai.intro": "I'm {persona}. What shall we plan?",
  "ai.welcomeBody": "Supports MCP tool scheduling and exam-countdown study plans ({mode}). Nothing is written to your calendar, and study blocks are locked, only after you confirm.",
  "ai.periodTitle": "How time blocks work: ",
  "ai.periodTail": ". With no time specified, I schedule from 08:00 onward first.",
  "ai.placeholder": "Tell me what you'd like to schedule…",
  "ai.promptLabel": "Scheduling request",
  "ai.newline": "Shift + Enter for a new line",
  "ai.send": "Send message",
  "ai.disclaimer": "AI suggestions are for reference only; events are added after you confirm",
  "ai.fab": "AI Butler",
  "ai.tryAsking": "Try asking",
  "ai.s1.label": "Dec 18 OS exam (8-chapter study plan)",
  "ai.s1.prompt": "I have an Operating Systems exam on 12/18 with 8 chapters. Please plan my study schedule.",
  "ai.s2.label": "Plan this week's study and rest",
  "ai.s2.prompt": "Schedule 2 hours to review calculus next Wednesday afternoon and 1 hour of gaming in the evening.",
  "ai.s3.label": "Find me a study slot",
  "ai.s3.prompt": "Find me a time next Wednesday afternoon for a two-hour study session.",
  "ai.groupFirst": "Please choose or create a group first so I can coordinate everyone's common free time.",
  "ai.noSlots": "No free slot of at least {h} hours found ({period}).",
  "ai.noSlotsGroup": "No common group slot of at least {h} hours found ({period}).",
  "ai.slotsPersonal": "Free slots of at least {h} hours for you ({period}): {slots}{more}.",
  "ai.slotsGroup": "Free slots of at least {h} hours for you and members sharing busy time in \"{group}\" ({period}): {slots}{more}.",
  "ai.slotsMore": ", plus {n} more",
  "list.sep": ", ",

  "proposal.title": "Schedule Proposal",
  "proposal.cancelAria": "Cancel proposal",
  "proposal.note": "Nothing is added until you confirm; conflicts are checked again before saving",
  "proposal.titleAria": "Proposal title",
  "proposal.locked": "🔒 Locked",
  "proposal.dateAria": "Proposal date",
  "proposal.categoryAria": "Proposal category",
  "proposal.startAria": "Proposal start time",
  "proposal.endAria": "Proposal end time",
  "proposal.conflict": "Conflict or already past",
  "proposal.ok": "No conflicts",
  "proposal.cancel": "Cancel",
  "proposal.another": "Another slot",
  "proposal.confirm": "Confirm",
  "delete.title": "Which one to delete?",
  "delete.cancelAria": "Cancel deletion",
  "delete.group": "Group \"{name}\"",
  "delete.hideForMe": "Hide for me",
  "delete.everyone": "Delete (everyone)",
  "delete.one": "Delete",

  "common.cancel": "Cancel",
  "common.close": "Close",
  "common.unknownError": "Unknown error",
  "common.noDeletePerm": "No permission to delete",
  "common.noEditPerm": "No permission to edit",
  "common.onlyCreatorDelete": "Only the event creator or the group owner can delete this",
  "common.noData": "The database returned no data",
  "common.countMismatch": "Row count mismatch",
  "common.me": "Me",
  "common.connectFail": "Connection failed",

  "modal.event.eyebrow": "Make time for yourself",
  "modal.category.eyebrow": "Organize your rhythm",
  "modal.persona.eyebrow": "Shape your time companion",
  "modal.group.eyebrow": "Bring friends together",
  "modal.event.new": "New Event",
  "modal.event.edit": "Edit Event",
  "modal.category.new": "New Category",
  "modal.category.edit": "Edit Category",
  "modal.persona.title": "Customize AI Butler Persona",
  "modal.join.title": "Join a Group",
  "modal.group.title": "Create a Group",
  "form.eventTitle": "Event title",
  "form.eventTitlePh": "e.g. Prepare design proposal",
  "form.category": "Category",
  "form.date": "Date",
  "form.start": "Start time",
  "form.end": "End time",
  "form.timeNote": "You can schedule from 06:00 to 24:00; an end time of 00:00 means midnight.",
  "form.deleteEvent": "Delete Event",
  "form.saveEvent": "Save Event",
  "form.categoryName": "Category name",
  "form.categoryNamePh": "e.g. Fitness, Clubs",
  "form.pickColor": "Choose a color",
  "form.pickColorAria": "Choose color {color}",
  "form.deleteCategory": "Delete Category",
  "form.saveCategory": "Save Category",
  "form.joinDesc": "Ask your friend to press \"Copy Invite Link\" in their group, then paste it here.",
  "form.inviteLink": "Invite link",
  "form.inviteLinkPh": "Paste invite link",
  "form.join": "Join Group",
  "form.butlerName": "Butler name",
  "form.butlerNamePh": "e.g. Room of Requirement Butler",
  "form.tone": "Tone",
  "form.catchphrase": "Catchphrase",
  "form.catchphrasePh": "e.g. Whatever you need will appear!",
  "form.strictness": "Strictness ({n} / 5)",
  "form.savePersona": "Save Persona",
  "form.groupDesc": "Once created, you can share schedules with friends and find a time that works for everyone.",
  "form.groupName": "Group name",
  "form.groupNamePh": "e.g. Weekend hiking crew",
  "form.groupHint": "Up to {n} characters. After creating, press \"Copy Invite Link\" to invite friends.",
  "form.createGroup": "Create Group",

  "toast.sessionExpired": "Your session expired. Please sign in again.",
  "toast.loadCategoriesFail": "Failed to load categories: {msg}",
  "toast.loadEventsFail": "Failed to load events: {msg}",
  "toast.joinFail": "Failed to join group: {msg}",
  "toast.joined": "Joined the group",
  "toast.loadGroupEventsFail": "Failed to load group events: {msg}",
  "toast.loadGroupsFail": "Failed to load groups: {msg}",
  "toast.loadBusyFail": "Failed to load members' busy time: {msg}",
  "confirm.deleteEvent": "Delete this event?",
  "toast.deleteFail": "Delete failed: {msg}",
  "toast.eventDeleted": "Event deleted",
  "toast.keepOneCategory": "Keep at least one category",
  "confirm.deleteCategory": "Delete \"{name}\"? Its events will move to \"{fallback}\".",
  "toast.categoryDeleted": "Category deleted",
  "toast.needTitle": "Please enter a title",
  "toast.endAfterStart": "End time must be later than start time",
  "toast.earliestStart": "The earliest start time is 06:00",
  "toast.noPast": "You can't schedule a date or time in the past",
  "toast.slotTaken": "This time slot is already taken. Please adjust it.",
  "toast.loginToAddEvent": "Please sign in to add events",
  "toast.pickGroup": "Please select a group first",
  "toast.saveFail": "Save failed: {msg}",
  "toast.groupEventSaved": "Group event saved",
  "toast.categoryNotFound": "Category not found. Please choose again.",
  "confirm.lockedEdit": "This study block is locked. Edit it anyway?",
  "toast.editFail": "Update failed: {msg}",
  "toast.eventEdited": "Event updated",
  "toast.eventSaved": "Event saved to the database",
  "toast.needCategoryName": "Please enter a category name",
  "toast.categoryExists": "That category name already exists",
  "toast.loginToAddCategory": "Please sign in to add categories",
  "toast.categoryEdited": "Category updated",
  "toast.addCategoryFail": "Failed to add category: {msg}",
  "toast.categorySaved": "New category saved to the database",
  "toast.loginToCreateGroup": "Please sign in to create a group",
  "toast.createGroupFail": "Failed to create group: {msg}",
  "toast.memberAddFail": "Group created, but adding you as a member failed: {msg}",
  "toast.groupSaved": "Group saved to the database",
  "toast.mcpSaved": "Saved MCP server \"{name}\"",
  "toast.mcpDeleted": "External MCP server removed",
  "toast.noOtherSlots": "No other slots fit these conditions. You can edit the proposal's date or time directly.",
  "toast.checkTime": "Please check the date and time (06:00–24:00)",
  "toast.conflict": "This slot conflicts or is already past. Adjust the time or pick another slot.",
  "toast.loginToSaveAi": "Please sign in to save the AI schedule",
  "toast.groupPlanFail": "Failed to save group schedule: {msg}",
  "toast.groupPlanSaved": "Group schedule saved",
  "toast.aiPlanFail": "Failed to save AI schedule: {msg}",
  "toast.studySaved": "Study plan saved and time blocks locked",
  "toast.aiPlanSaved": "AI schedule saved to the database",
  "toast.pasteInvite": "Please paste the full invite link",
  "toast.hiddenForMe": "Hidden from your personal calendar; it stays in the group",
  "confirm.deleteItem": "Delete \"{title}\" ({when})?{warning}",
  "confirm.lockedWarn": "\nThis is a locked study block. Please confirm again before deleting.",
  "confirm.groupWarn": "\nThis is a group event. Deleting it removes it for every member.",
  "toast.itemDeleted": "Deleted \"{title}\"",
  "confirm.clearChat": "Clear the chat history? Events on your calendar will not be deleted.",
  "toast.personaUpdated": "Updated the persona for \"{name}\"",
  "toast.colorFail": "Failed to save color: {msg}",
  "toast.colorUpdated": "Your color has been updated",
  "toast.sharingFail": "Failed to update busy-time sharing: {msg}",
  "toast.sharingOn": "Busy-time sharing is on for this group",
  "toast.sharingOff": "Busy-time sharing is off for this group",
  "toast.inviteFail": "Failed to create invite link: {msg}",
  "toast.inviteCopied": "Invite link copied. Send it to a friend to join.",
  "prompt.copyInvite": "Please copy the invite link manually",
};

const dictionaries: Record<Lang, Record<TranslationKey, string>> = { zh, en };

export function translate(
  lang: Lang,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const template = dictionaries[lang][key] ?? dictionaries.zh[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

/* ---------- 語言狀態（外部 store，所有元件共用） ---------- */

const listeners = new Set<() => void>();
let currentLang: Lang | null = null;

export function getLang(): Lang {
  if (typeof window === "undefined") return "zh";
  if (currentLang === null) {
    try {
      currentLang = window.localStorage.getItem(STORAGE_KEY) === "en" ? "en" : "zh";
    } catch {
      currentLang = "zh";
    }
  }
  return currentLang;
}

function getServerLang(): Lang {
  return "zh";
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    currentLang = event.newValue === "en" ? "en" : "zh";
    onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function setLang(next: Lang) {
  currentLang = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // 無法儲存時，語言只在這次瀏覽有效
  }
  listeners.forEach((listener) => listener());
}

export function useLanguage() {
  const lang = useSyncExternalStore(subscribe, getLang, getServerLang);

  // 讓 CSS 可依語言微調字體（html[lang="en"] / html[lang="zh-Hant"]）
  useEffect(() => {
    document.documentElement.lang = lang === "en" ? "en" : "zh-Hant";
  }, [lang]);

  const t = (key: TranslationKey, params?: Record<string, string | number>) =>
    translate(lang, key, params);

  return { lang, setLang, t };
}

/* ---------- 日期 / 星期 / 類別名稱 ---------- */

export const WEEKDAY_NAMES: Record<Lang, string[]> = {
  zh: ["週一", "週二", "週三", "週四", "週五", "週六", "週日"],
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
};

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function formatDateLabel(date: Date, lang: Lang) {
  return lang === "en"
    ? `${MONTH_SHORT[date.getMonth()]} ${date.getDate()}`
    : `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatWeekdayLabel(date: Date, lang: Lang) {
  return WEEKDAY_NAMES[lang][(date.getDay() + 6) % 7];
}

export function formatMonthYear(date: Date, lang: Lang) {
  return lang === "en"
    ? `${MONTH_LONG[date.getMonth()]} ${date.getFullYear()}`
    : `${date.getFullYear()}年${date.getMonth() + 1}月`;
}

const CATEGORY_KEYS: Record<string, TranslationKey> = {
  "學習": "cat.study",
  "工作": "cat.work",
  "娛樂": "cat.fun",
  "運動": "cat.sport",
  "小組行程": "cat.groupEvent",
  "忙碌中": "cat.busy",
};

/** 預設類別翻譯顯示；使用者自訂的類別名稱維持原樣 */
export function categoryLabel(name: string, lang: Lang) {
  const key = CATEGORY_KEYS[name];
  return key ? translate(lang, key) : name;
}
