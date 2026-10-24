const D = require('./defaults')

function pad2(n) {
  return n < 10 ? '0' + n : String(n)
}

function toDate(value) {
  if (value instanceof Date) return new Date(value.getTime())
  if (typeof value === 'number') return new Date(value)
  if (typeof value === 'string' && value) {
    const m = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    const d = new Date(value.replace(/-/g, '/'))
    if (!isNaN(d.getTime())) return d
  }
  return new Date()
}

function startOfDay(value) {
  const d = toDate(value)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

function formatDate(value) {
  const d = toDate(value)
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
}

function formatMonthDay(value) {
  const d = toDate(value)
  return (d.getMonth() + 1) + '月' + d.getDate() + '日'
}

/** 周一=1 … 周日=7 */
function weekdayOf(value) {
  const g = toDate(value).getDay()
  return g === 0 ? 7 : g
}

function addDays(value, days) {
  const d = startOfDay(value)
  d.setDate(d.getDate() + days)
  return d
}

function startOfWeek(value) {
  const d = startOfDay(value)
  d.setDate(d.getDate() - (weekdayOf(d) - 1))
  return d
}

function dayDiff(a, b) {
  return Math.round((startOfDay(a).getTime() - startOfDay(b).getTime()) / 86400000)
}

function toMinutes(hhmm) {
  if (typeof hhmm !== 'string') return null
  const m = hhmm.match(/^(\d{1,2}):(\d{2})/)
  if (!m) return null
  return Number(m[1]) * 60 + Number(m[2])
}

function formatHM(minutes) {
  if (minutes === null || minutes === undefined || isNaN(minutes)) return '--:--'
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440
  return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60)
}

function nowMinutes(value) {
  const d = value ? toDate(value) : new Date()
  return d.getHours() * 60 + d.getMinutes()
}

/** 规范化节次时间表 */
function normalizeSections(sections) {
  if (!Array.isArray(sections) || !sections.length) return D.DEFAULT_SECTIONS.map(s => ({ ...s }))
  const list = sections
    .filter(s => s && (s.start || s.end))
    .map((s, i) => {
      const index = Number(s.index)
      return {
        index: index > 0 ? index : i + 1,
        start: typeof s.start === 'string' ? s.start.trim() : '',
        end: typeof s.end === 'string' ? s.end.trim() : '',
      }
    })
    .sort((a, b) => a.index - b.index)
  return list.length ? list : D.DEFAULT_SECTIONS.map(s => ({ ...s }))
}

function sectionByIndex(sections, index) {
  const list = sections || D.DEFAULT_SECTIONS
  return list.find(s => Number(s.index) === Number(index)) || null
}

function sectionStart(sections, index) {
  const s = sectionByIndex(sections, index)
  return s && s.start ? s.start : ''
}

function sectionEnd(sections, index) {
  const s = sectionByIndex(sections, index)
  return s && s.end ? s.end : ''
}

/** 课程起止时间（含分钟数） */
function courseTimeRange(course, sections) {
  const start = sectionStart(sections, course.start_section)
  let end = sectionEnd(sections, course.end_section)
  if (!end) {
    const sm = toMinutes(start)
    end = sm === null ? '' : formatHM(sm + 45)
  }
  return {
    start: start || '--:--',
    end: end || '--:--',
    startMinutes: toMinutes(start),
    endMinutes: toMinutes(end),
  }
}

/** 学期第几周；未设置学期起始日期时返回 null（表示不按周过滤） */
function semesterWeek(semesterStart, date) {
  if (!semesterStart) return null
  const diff = dayDiff(date, semesterStart)
  if (diff < 0) return null
  return Math.floor(diff / 7) + 1
}

function weekMatches(week, course) {
  if (week === null || week === undefined) return true
  const ws = Number(course.week_start) || 1
  const we = Number(course.week_end) || 18
  if (week < ws || week > we) return false
  const type = course.week_type || 'all'
  if (type === 'odd') return week % 2 === 1
  if (type === 'even') return week % 2 === 0
  return true
}

/** 解析 "1-16周(单)" 这类周次描述 */
function parseWeekSpec(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw)
  const type = /单/.test(text) ? 'odd' : /双/.test(text) ? 'even' : 'all'
  const nums = text.match(/\d+/g)
  if (!nums || !nums.length) return { week_start: 1, week_end: 18, week_type: type }
  const list = nums.map(Number).filter(n => n > 0 && n <= 30)
  if (!list.length) return { week_start: 1, week_end: 18, week_type: type }
  return { week_start: Math.min.apply(null, list), week_end: Math.max.apply(null, list), week_type: type }
}

function weekLabel(course) {
  if (course.weeks_raw) return String(course.weeks_raw)
  const ws = Number(course.week_start) || 1
  const we = Number(course.week_end) || 18
  const type = course.week_type || 'all'
  let label = ws === we ? '第' + ws + '周' : ws + '-' + we + '周'
  if (type === 'odd') label += '(单)'
  if (type === 'even') label += '(双)'
  return label
}

function sectionLabel(course) {
  const a = Number(course.start_section) || 1
  const b = Number(course.end_section) || a
  return a === b ? a + '节' : a + '-' + b + '节'
}

/** 按课程名稳定分配颜色 */
function colorFor(name) {
  const s = String(name || '')
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 100003
  return D.COURSE_COLORS[h % D.COURSE_COLORS.length]
}

function courseColor(course) {
  return (course && course.color) || colorFor(course && course.name)
}

/** 某天要上的课 */
function coursesForDate(courses, sections, date, semesterStart) {
  const wd = weekdayOf(date)
  const week = semesterWeek(semesterStart, date)
  return (courses || [])
    .filter(c => Number(c.weekday) === wd && weekMatches(week, c))
    .map(c => {
      const range = courseTimeRange(c, sections)
      return Object.assign({}, c, { range, week, color: courseColor(c) })
    })
    .sort((a, b) => (a.range.startMinutes || 0) - (b.range.startMinutes || 0))
}

/**
 * 下一节课。返回 { course, date, dayOffset, minutesUntil, running }
 * 找不到返回 null。
 */
function findNextCourse(courses, sections, semesterStart, totalWeeks, from) {
  const now = from ? toDate(from) : new Date()
  const nowMin = nowMinutes(now)
  for (let offset = 0; offset <= 7; offset++) {
    const date = addDays(now, offset)
    const week = semesterWeek(semesterStart, date)
    if (week !== null && totalWeeks && week > Number(totalWeeks)) continue
    const list = coursesForDate(courses, sections, date, semesterStart).filter(item => {
      if (item.range.startMinutes === null) return false
      if (offset === 0) return item.range.startMinutes > nowMin
      return true
    })
    if (list.length) {
      const item = list[0]
      return {
        course: item,
        date,
        dayOffset: offset,
        minutesUntil: offset * 1440 + item.range.startMinutes - nowMin,
      }
    }
  }
  return null
}

/** 正在上的课（同一天内 start<=now<end） */
function findCurrentCourse(courses, sections, semesterStart, from) {
  const now = from ? toDate(from) : new Date()
  const nowMin = nowMinutes(now)
  const today = coursesForDate(courses, sections, now, semesterStart)
  return (
    today.find(item => {
      const { startMinutes, endMinutes } = item.range
      if (startMinutes === null) return false
      const end = endMinutes === null ? startMinutes + 45 : endMinutes
      return nowMin >= startMinutes && nowMin < end
    }) || null
  )
}

/** 把分钟差格式化成「1小时20分钟」 */
function humanDuration(minutes) {
  const m = Math.max(0, Math.round(minutes))
  const h = Math.floor(m / 60)
  const rest = m % 60
  if (h && rest) return h + '小时' + rest + '分钟'
  if (h) return h + '小时'
  return rest + '分钟'
}

function relativeDayLabel(dayOffset) {
  if (dayOffset === 0) return '今天'
  if (dayOffset === 1) return '明天'
  if (dayOffset === 2) return '后天'
  return '第' + (dayOffset + 1) + '天'
}

// 常量表原样转出：页面统一从 tt 取，避免再从 defaults 引一次
module.exports = {
  WEEKDAY_LABELS: D.WEEKDAY_LABELS,
  WEEKDAY_SHORT: D.WEEKDAY_SHORT,
  WEEK_TYPE_LABELS: D.WEEK_TYPE_LABELS,
  COURSE_COLORS: D.COURSE_COLORS,
  DEFAULT_SECTIONS: D.DEFAULT_SECTIONS,
  pad2,
  toDate,
  startOfDay,
  formatDate,
  formatMonthDay,
  weekdayOf,
  addDays,
  startOfWeek,
  dayDiff,
  toMinutes,
  formatHM,
  nowMinutes,
  normalizeSections,
  sectionByIndex,
  sectionStart,
  sectionEnd,
  courseTimeRange,
  semesterWeek,
  weekMatches,
  parseWeekSpec,
  weekLabel,
  sectionLabel,
  colorFor,
  courseColor,
  coursesForDate,
  findNextCourse,
  findCurrentCourse,
  humanDuration,
  relativeDayLabel,
}
