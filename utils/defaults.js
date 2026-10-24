// 默认作息：按国内高校最常见的排法，与课表上的「上午 / 下午 / 晚上」标注一致
//   1-4 节 上午、5-8 节 下午、9-10 节 晚上
// 课表文件里通常只写节次，时间要靠这张表换算；用户可在「我的 → 作息时间」里改成自己学校的。
const DEFAULT_SECTIONS = [
  { index: 1, start: '08:00', end: '08:45' },
  { index: 2, start: '08:50', end: '09:35' },
  { index: 3, start: '10:00', end: '10:45' },
  { index: 4, start: '10:50', end: '11:35' },
  { index: 5, start: '14:00', end: '14:45' },
  { index: 6, start: '14:50', end: '15:35' },
  { index: 7, start: '16:00', end: '16:45' },
  { index: 8, start: '16:50', end: '17:35' },
  { index: 9, start: '19:00', end: '19:45' },
  { index: 10, start: '19:50', end: '20:35' },
  { index: 11, start: '20:40', end: '21:25' },
  { index: 12, start: '21:30', end: '22:15' },
]

module.exports = {
  DEFAULT_SECTIONS,
  WEEKDAY_LABELS: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
  WEEKDAY_SHORT: ['一', '二', '三', '四', '五', '六', '日'],
  COURSE_COLORS: [
    '#3b6ef6',
    '#0ea5e9',
    '#10b981',
    '#f59e0b',
    '#ef4444',
    '#8b5cf6',
    '#ec4899',
    '#14b8a6',
    '#f97316',
    '#6366f1',
  ],
  WEEK_TYPE_LABELS: {
    all: '每周',
    odd: '单周',
    even: '双周',
  },
}
