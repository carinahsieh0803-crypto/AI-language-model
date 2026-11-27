import streamlit as st
import pandas as pd
import requests
import os

st.set_page_config(page_title="FocusQuest - AI 學習教練", layout="wide")

# ==========================================
# 1. 初始化 Session State (System 1 記憶體暫存)
# ==========================================
if "tasks" not in st.session_state:
    # 預設 3 項任務，預設 done=False 以呈現截圖中的「0 / 3 項」
    st.session_state.tasks = [
        {"day": "週三 (Wed)", "start": 9, "end": 11, "time": "09:00 - 11:00", "title": "複習 AI 系統整合 Ch.1-Ch.4", "category": "學習", "done": False},
        {"day": "週三 (Wed)", "start": 14, "end": 16, "time": "14:00 - 16:00", "title": "專題會議與簡報撰寫", "category": "工作", "done": False},
        {"day": "週三 (Wed)", "start": 19, "end": 21, "time": "19:00 - 21:00", "title": "演算法題庫練習", "category": "學習", "done": False},
    ]

if "group_schedules" not in st.session_state:
    st.session_state.group_schedules = {
        "李煜東": [
            {"day": "週三 (Wed)", "start": 10, "end": 12, "time": "10:00 - 12:00", "task": "準備資料庫考試", "status": "已完成"},
            {"day": "週三 (Wed)", "start": 19, "end": 21, "time": "19:00 - 21:00", "task": "英文讀書會", "status": "待開始"},
        ],
        "宋亞軒": [
            {"day": "週三 (Wed)", "start": 14, "end": 16, "time": "14:00 - 16:00", "task": "專題程式開發", "status": "進行中"},
            {"day": "週三 (Wed)", "start": 20, "end": 22, "time": "20:00 - 22:00", "task": "運動健身", "status": "待開始"},
        ],
    }

if "current_micro_task" not in st.session_state:
    st.session_state.current_micro_task = "尚未產生微任務，請先至「AI 行為教練」分析拖延原因。"

if "stats" not in st.session_state:
    st.session_state.stats = {
        "start_delays_min": [12, 8, 5],
        "focus_minutes": 45,
        "distraction_count": 3,
        "recovery_success": 2
    }

# ==========================================
# 2. System 1 單一 LLM 呼叫函式 (無 MCP)
# ==========================================
def call_system1_llm(prompt: str) -> str:
    api_key = os.getenv("OPENAI_API_KEY", "")
    if not api_key:
        if "拖延原因" in prompt:
            return (
                "💡 **AI 教練分析**：你目前因為覺得範圍太大而產生啟動阻力。\n\n"
                "🎯 **3～5 分鐘微任務挑戰**：\n"
                "「先不要管整份進度，現在打開講義第 1 頁，在 5 分鐘內找出 3 個重要觀念即可！」"
            )
        elif "分心了" in prompt:
            return (
                "🔄 **AI 中斷恢復引導**：分心是很正常的現象，不需要自責！\n\n"
                "👉 **立即恢復動作**：請深呼吸一次，把手機翻面蓋上，只要再看螢幕上的『最後一段文字』3 分鐘就好。"
            )
        return "AI 教練建議：先從 5 分鐘可完成的小步驟開始！"
    
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    payload = {
        "model": "gpt-4o-mini",
        "messages": [
            {"role": "system", "content": "你是一位溫暖且具體的 AI 學習行為教練，專門給出 3~5 分鐘可完成的微任務。"},
            {"role": "user", "content": prompt}
        ]
    }
    try:
        res = requests.post("https://api.openai.com/v1/chat/completions", headers=headers, json=payload, timeout=10)
        return res.json()["choices"][0]["message"]["content"]
    except Exception as e:
        return f"API 呼叫失敗: {e}"

# ==========================================
# 3. 頂部標題與導覽列
# ==========================================
st.title("🎓 FocusQuest：AI 學習行為教練")
st.caption("Educational Technology (EdTech) | 學習計畫・小組行事曆共享・AI 微任務與分心恢復")

tab1, tab2, tab3, tab4, tab5, tab6 = st.tabs([
    "📅 學習計畫 (原時間安排)",
    "👥 小組共享 (行事曆與進度)",
    "🧠 AI 行為教練 (拖延與微任務)",
    "⏱️ 專注挑戰 (計時與分心恢復)",
    "📈 學習行為報告",
    "🗓️ 個人行事曆"
])

# ==========================================
# Tab 1: 學習計畫 (個人時間安排)
# ==========================================
with tab1:
    st.subheader("📅 個人學習任務管理")
    col1, col2 = st.columns([1, 2])
    with col1:
        new_day = st.selectbox("選擇日期", ["週一 (Mon)", "週二 (Tue)", "週三 (Wed)", "週四 (Thu)", "週五 (Fri)"], index=2)
        c_start, c_end = st.columns(2)
        new_start = c_start.number_input("開始時間 (時)", min_value=8, max_value=21, value=16)
        new_end = c_end.number_input("結束時間 (時)", min_value=9, max_value=22, value=18)
        new_title = st.text_input("學習或工作任務名稱", "準備 AI 模型系統整合報告")
        new_cat = st.selectbox("類別", ["學習", "工作", "讀書會", "其他"])
        
        if st.button("➕ 新增至我的行程表"):
            time_str = f"{new_start:02d}:00 - {new_end:02d}:00"
            st.session_state.tasks.append({
                "day": new_day,
                "start": int(new_start),
                "end": int(new_end),
                "time": time_str,
                "title": new_title,
                "category": new_cat,
                "done": False
            })
            st.success("已加入個人行程與小組共享行事曆！")
            st.rerun()

    with col2:
        st.write("**目前行程與任務完成狀態（勾選後將同步更新至小組共享）：**")
        for idx, task in enumerate(st.session_state.tasks):
            checked = st.checkbox(
                f"[{task['day']}] {task['time']} | 【{task['category']}】{task['title']}",
                value=task["done"],
                key=f"task_{idx}"
            )
            st.session_state.tasks[idx]["done"] = checked

# ==========================================
# Tab 2: 小組共享 (保留原圖內容 + 新增視覺化行事曆)
# ==========================================
with tab2:
    # --- A. 完整保留你截圖中的「我的今日任務完成進度」與「組員展開清單」 ---
    my_done = sum(1 for t in st.session_state.tasks if t["done"])
    my_total = len(st.session_state.tasks)
    st.metric("我的今日任務完成進度", f"{my_done} / {my_total} 項")

    for member, items in st.session_state.group_schedules.items():
        with st.expander(f"👤 組員：{member} 的共享時段與進度", expanded=True):
            for item in items:
                st.markdown(f"* 🕒 {item['time']} | 📚 {item['task']} | 狀態：**{item['status']}**")

    st.divider()

    # --- B. 新增：個人與小組成員共享行事曆 (Calendar View) ---
    st.subheader("🗓️ 個人與小組成員共享行事曆")
    
    cal_col1, cal_col2 = st.columns([3, 1])
    with cal_col2:
        selected_cal_day = st.selectbox(
            "📅 選擇檢視日期",
            ["週一 (Mon)", "週二 (Tue)", "週三 (Wed)", "週四 (Thu)", "週五 (Fri)"],
            index=2
        )
        show_members = st.multiselect(
            "👁️ 顯示成員行程",
            ["我 (Me)"] + list(st.session_state.group_schedules.keys()),
            default=["我 (Me)", "李煜東", "宋亞軒"]
        )
        
        with st.expander("➕ 快速新增組員行程"):
            target_member = st.selectbox("選擇成員", list(st.session_state.group_schedules.keys()))
            m_start = st.number_input("開始 (時)", 8, 21, 12, key="m_s")
            m_end = st.number_input("結束 (時)", 9, 22, 14, key="m_e")
            m_task = st.text_input("組員任務名稱", "小組專題討論")
            m_status = st.selectbox("任務狀態", ["待開始", "進行中", "已完成"])
            if st.button("加入組員行事曆"):
                st.session_state.group_schedules[target_member].append({
                    "day": selected_cal_day,
                    "start": int(m_start),
                    "end": int(m_end),
                    "time": f"{int(m_start):02d}:00 - {int(m_end):02d}:00",
                    "task": m_task,
                    "status": m_status
                })
                st.rerun()

    with cal_col1:
        # 建立 08:00 ~ 22:00 的逐時行事曆資料表
        hours = list(range(8, 22))
        calendar_rows = []
        
        for h in hours:
            slot_label = f"{h:02d}:00 - {h+1:02d}:00"
            row_data = {"🕒 時段": slot_label}
            busy_count = 0
            
            # 1. 填入「我 (Me)」的行程
            if "我 (Me)" in show_members:
                my_cell = ""
                for t in st.session_state.tasks:
                    if t["day"] == selected_cal_day and t["start"] <= h < t["end"]:
                        status_icon = "✅" if t["done"] else "📌"
                        my_cell = f"{status_icon} {t['title']} ({t['category']})"
                        busy_count += 1
                row_data["🙋‍♂️ 我 (Me)"] = my_cell if my_cell else "—"
            
            # 2. 填入各組員的行程
            for member in st.session_state.group_schedules.keys():
                if member in show_members:
                    mem_cell = ""
                    for item in st.session_state.group_schedules[member]:
                        item_day = item.get("day", "週三 (Wed)")
                        if item_day == selected_cal_day and item["start"] <= h < item["end"]:
                            icon = "✅" if item["status"] == "已完成" else ("⏳" if item["status"] == "進行中" else "📅")
                            mem_cell = f"{icon} {item['task']} [{item['status']}]"
                            busy_count += 1
                    row_data[f"👤 {member}"] = mem_cell if mem_cell else "—"
            
            # 3. 自動判斷是否為「全員共同空檔」
            row_data["✨ 小組共同空檔"] = "🟢 全員有空 (可排共學/討論)" if busy_count == 0 else "🔴 已有行程"
            calendar_rows.append(row_data)

        df_cal = pd.DataFrame(calendar_rows)

        # 為行事曆加上底色視覺化樣式
        def style_calendar(val):
            if isinstance(val, str):
                if "🟢 全員有空" in val:
                    return "background-color: #e6f4ea; color: #137333; font-weight: bold;"
                elif "🔴 已有行程" in val:
                    return "color: #9aa0a6;"
                elif "✅" in val:
                    return "background-color: #e8f0fe; color: #1967d2; font-weight: 500;"
                elif "⏳" in val or "📌" in val or "📅" in val:
                    return "background-color: #fef7e0; color: #b06000; font-weight: 500;"
            return ""

        st.dataframe(
            df_cal.style.map(style_calendar),
            use_container_width=True,
            hide_index=True,
            height=530
        )

# ==========================================
# Tab 3: AI 行為教練 (拖延原因分析與微任務)
# ==========================================
with tab3:
    st.subheader("🧠 AI 拖延原因分析與微任務產生器")
    target_task = st.selectbox("選擇你現在遲遲無法開始的任務：", [t["title"] for t in st.session_state.tasks])
    reason = st.radio(
        "請選擇你目前無法開始的主要原因：",
        ["不知道從哪裡開始", "覺得任務太困難", "沒有動力", "容易被其他事情吸引"]
    )
    custom_note = st.text_input("補充說明（選填，可用於測試 System 1 缺陷）：", "")
    
    if st.button("🚀 請 AI 教練幫我拆解 3~5 分鐘微任務"):
        prompt = f"使用者的任務是「{target_task}」，目前無法開始的拖延原因是「{reason}」。補充說明：{custom_note}。請分析原因並給出一個 3~5 分鐘就能立刻完成的微任務。"
        reply = call_system1_llm(prompt)
        st.session_state.current_micro_task = reply
        st.markdown(reply)

# ==========================================
# Tab 4: 專注挑戰 (計時器與分心恢復)
# ==========================================
with tab4:
    st.subheader("⏱️ 微任務專注計時與分心恢復")
    st.markdown(f"**當前執行的微任務：**\n> {st.session_state.current_micro_task}")
    
    c1, c2, c3 = st.columns(3)
    with c1:
        focus_duration = st.number_input("設定專注時間 (分鐘)", min_value=3, max_value=60, value=5)
        if st.button("▶️ 開始專注挑戰"):
            st.session_state.stats["focus_minutes"] += focus_duration
            st.success(f"已啟動 {focus_duration} 分鐘專注計時！")
    with c2:
        if st.button("⚠️ 我分心了 (紀錄中斷並請求引導)"):
            st.session_state.stats["distraction_count"] += 1
            recovery_prompt = f"使用者在執行「{st.session_state.current_micro_task}」時按下『我分心了』，請提供溫和且具體的重新開始引導。"
            st.session_state.recovery_msg = call_system1_llm(recovery_prompt)
    with c3:
        if st.button("🔥 我已重新開始專注！"):
            st.session_state.stats["recovery_success"] += 1
            st.balloons()
            st.success("成功從分心中恢復！已計入恢復率統計。")

    if "recovery_msg" in st.session_state:
        st.warning(st.session_state.recovery_msg)

# ==========================================
# Tab 5: 學習行為報告
# ==========================================
with tab5:
    st.subheader("📈 個人學習行為分析報告")
    s = st.session_state.stats
    avg_start = round(sum(s["start_delays_min"]) / len(s["start_delays_min"]), 1)
    recovery_rate = round((s["recovery_success"] / max(1, s["distraction_count"])) * 100, 1)
    
    m1, m2, m3, m4 = st.columns(4)
    m1.metric("⏱️ 平均任務啟動時間", f"{avg_start} 分鐘", "-2.5 分鐘")
    m2.metric("🎯 累積專注時長", f"{s['focus_minutes']} 分鐘", "+5 分鐘")
    m3.metric("⚡ 期間中斷次數", f"{s['distraction_count']} 次")
    m4.metric("🔄 中斷後重新開始比例", f"{recovery_rate}%")

# ==========================================
# Tab 6: 個人行事曆介面（月曆 / 週曆切換）
# 保留前五個分頁與原有功能，直接讀取原本的 tasks 資料
# ==========================================
with tab6:
    import calendar as py_calendar
    from datetime import date, timedelta
    import html

    st.subheader("🗓️ 我的個人行事曆")
    st.caption("可切換月曆與週曆；行程直接讀取「學習計畫」的個人任務資料。")

    # 原始資料只有星期幾，這裡先將每週固定行程映射到所選日期所在的週。
    # 若之後將任務儲存成真正的日期欄位，即可改成每筆行程各自的年月日。
    today = date.today()
    if "personal_calendar_anchor_date" not in st.session_state:
        st.session_state.personal_calendar_anchor_date = today

    mode_col, date_col = st.columns([1, 2])
    with mode_col:
        calendar_mode = st.radio(
            "行事曆檢視方式",
            ["月曆", "週曆"],
            horizontal=True,
            key="personal_calendar_mode"
        )
    with date_col:
        anchor_date = st.date_input(
            "選擇要查看的日期",
            value=st.session_state.personal_calendar_anchor_date,
            key="personal_calendar_anchor_picker"
        )
        st.session_state.personal_calendar_anchor_date = anchor_date

    # 星期一至星期五對應原始任務資料的 day 欄位。
    weekday_labels = {
        0: "週一 (Mon)",
        1: "週二 (Tue)",
        2: "週三 (Wed)",
        3: "週四 (Thu)",
        4: "週五 (Fri)",
    }
    weekday_names = ["一", "二", "三", "四", "五", "六", "日"]

    def tasks_for_date(day_date):
        """依照日期的星期，讀取原本每週固定的個人行程。"""
        label = weekday_labels.get(day_date.weekday())
        if label is None:
            return []
        found = [
            (idx, task)
            for idx, task in enumerate(st.session_state.tasks)
            if task.get("day") == label
        ]
        return sorted(found, key=lambda pair: pair[1].get("start", 0))

    def render_task_card(task, compact=False):
        title = html.escape(str(task.get("title", "未命名行程")))
        category = html.escape(str(task.get("category", "其他")))
        start_time = int(task.get("start", 0))
        end_time = int(task.get("end", 0))
        done = task.get("done", False)
        icon = "✅" if done else "📌"
        bg = "#eaf5ee" if done else "#eef4ff"
        border = "#79b88b" if done else "#83a9e8"
        padding = "5px" if compact else "9px"
        font_size = "12px" if compact else "14px"
        st.markdown(
            f"<div style='background:{bg}; border-left:4px solid {border}; "
            f"border-radius:6px; padding:{padding}; margin:3px 0; "
            f"font-size:{font_size}; overflow-wrap:anywhere;'>"
            f"<b>{start_time:02d}:00–{end_time:02d}:00</b><br>"
            f"{icon} {title}<br><span style='color:#666'>{category}</span></div>",
            unsafe_allow_html=True
        )

    def render_day_details(day_date):
        st.markdown(f"### 📍 {day_date.strftime('%Y/%m/%d')}（星期{weekday_names[day_date.weekday()]}）")
        day_tasks = tasks_for_date(day_date)
        if day_date.weekday() >= 5:
            st.info("原本的學習計畫只設定星期一至星期五，週末目前沒有可對應的固定行程。")
        elif not day_tasks:
            st.info("這一天目前沒有安排個人行程，可以到「📅 學習計畫」或下方新增。")
        else:
            for _, task in day_tasks:
                render_task_card(task)

    if calendar_mode == "週曆":
        st.markdown("### 📆 每週行程")
        week_start = anchor_date - timedelta(days=anchor_date.weekday())
        week_dates = [week_start + timedelta(days=i) for i in range(7)]
        cols = st.columns(7)
        for col, day_date in zip(cols, week_dates):
            with col:
                is_selected = day_date == anchor_date
                st.markdown(
                    f"**{'📍 ' if is_selected else ''}{day_date.strftime('%m/%d')}**  "
                    f"<span style='color:#666'>週{weekday_names[day_date.weekday()]}</span>",
                    unsafe_allow_html=True
                )
                day_tasks = tasks_for_date(day_date)
                if not day_tasks:
                    st.caption("—")
                for _, task in day_tasks:
                    render_task_card(task, compact=True)

        st.divider()
        render_day_details(anchor_date)

    else:
        st.markdown(f"### 🗓️ {anchor_date.year} 年 {anchor_date.month} 月")
        month_grid = py_calendar.Calendar(firstweekday=0).monthdatescalendar(
            anchor_date.year, anchor_date.month
        )

        # 使用 7 欄月曆格子呈現整個月；格子內顯示當天的個人行程。
        header_cols = st.columns(7)
        for col, day_name in zip(header_cols, weekday_names):
            with col:
                st.markdown(f"**星期{day_name}**")

        for week in month_grid:
            cols = st.columns(7)
            for col, day_date in zip(cols, week):
                with col:
                    in_month = day_date.month == anchor_date.month
                    day_color = "#222" if in_month else "#b7b7b7"
                    selected_border = "2px solid #5487d8" if day_date == anchor_date else "1px solid #e0e0e0"
                    st.markdown(
                        f"<div style='border:{selected_border}; border-radius:7px; "
                        f"padding:5px; min-height:34px; color:{day_color}; "
                        f"background:{'#f1f6ff' if day_date == anchor_date else '#ffffff'};'>"
                        f"<b>{day_date.day}</b></div>",
                        unsafe_allow_html=True
                    )
                    day_tasks = tasks_for_date(day_date)
                    for _, task in day_tasks[:3]:
                        render_task_card(task, compact=True)
                    if len(day_tasks) > 3:
                        st.caption(f"另有 {len(day_tasks) - 3} 個行程")

        st.divider()
        render_day_details(anchor_date)

    st.divider()
    st.subheader("➕ 快速新增個人行程")
    st.caption("新增的行程會寫入原本的個人任務清單，因此也會出現在「學習計畫」及相關功能中。")

    default_weekday = anchor_date.weekday() if anchor_date.weekday() < 5 else 0
    with st.form("personal_calendar_add_form"):
        add_col1, add_col2 = st.columns(2)
        with add_col1:
            calendar_add_day = st.selectbox(
                "星期",
                list(weekday_labels.values()),
                index=default_weekday,
                key="calendar_add_day"
            )
            calendar_add_title = st.text_input(
                "行程名稱",
                placeholder="例如：小組報告討論",
                key="calendar_add_title"
            )
            calendar_add_category = st.selectbox(
                "類別", ["學習", "工作", "讀書會", "其他"],
                key="calendar_add_category"
            )
        with add_col2:
            calendar_add_start = st.number_input(
                "開始時間", min_value=8, max_value=21, value=14, step=1,
                key="calendar_add_start"
            )
            calendar_add_end = st.number_input(
                "結束時間", min_value=9, max_value=22, value=16, step=1,
                key="calendar_add_end"
            )
        calendar_add_submit = st.form_submit_button("新增到個人行事曆")

    if calendar_add_submit:
        if not calendar_add_title.strip():
            st.error("請先輸入行程名稱。")
        elif calendar_add_end <= calendar_add_start:
            st.error("結束時間必須晚於開始時間。")
        else:
            st.session_state.tasks.append({
                "day": calendar_add_day,
                "start": int(calendar_add_start),
                "end": int(calendar_add_end),
                "time": f"{int(calendar_add_start):02d}:00 - {int(calendar_add_end):02d}:00",
                "title": calendar_add_title.strip(),
                "category": calendar_add_category,
                "done": False
            })
            st.success("已新增行程！原本的學習計畫也會同步更新。")
            st.rerun()
