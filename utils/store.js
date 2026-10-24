const { cloud } = require('./cloud')
const timetable = require('./timetable')

const COURSE_FIELDS = [
  'name',
  'teacher',
  'location',
  'weekday',
  'start_section',
  'end_section',
  'week_start',
  'week_end',
  'week_type',
  'weeks_raw',
  'color',
  'note',
  'source',
]

function normalizeError(error, fallback) {
  const err = new Error((error && error.message) || fallback || '操作失败，请稍后重试')
  if (error) {
    err.kind = error.kind
    err.code = error.code
  }
  return err
}

function friendlyError(error, fallback) {
  const kind = error && error.kind
  if (kind === 'unauthenticated') return '登录状态已失效，请重新登录'
  if (kind === 'permission-denied') return '没有权限执行该操作'
  if (kind === 'credits-exhausted') return '云服务额度已用尽，请在「设置 → 数据管理 → 应用」中查看'
  if (kind === 'rate-limited') return '操作过于频繁，请稍后再试'
  if (kind === 'network') return '网络连接失败，请检查网络后重试'
  if (kind === 'backend-unavailable') return '服务暂时不可用，请稍后再试'
  if (kind === 'invalid-request') return (error && error.message) || '请求参数有误'
  const message = String((error && error.message) || '')
  if (message === 'EMPTYRESULT') {
    return '大模型这次没有返回内容，请再试一次；也可以直接「粘贴课表文字」导入，这条路径最稳。'
  }
  if (message === 'BADJSON') {
    return '大模型返回的内容不是完整的课表数据，请再试一次；也可以直接「粘贴课表文字」导入。'
  }
  if (message === 'MODEL_REASONING_ONLY') {
    return '大模型只给出了思考过程、没有给结果，请再试一次；也可以直接「粘贴课表文字」导入。'
  }
  if (message === 'MODEL_REFUSED') {
    return '大模型没有处理这份内容，请换一份课表重试；也可以直接「粘贴课表文字」导入。'
  }
  // 兜底：底层的 JS 报错不直接抛给用户
  if (/cannot read propert|is not defined|is not a function|of null|of undefined/i.test(message)) {
    return '这一步没有完成，请再试一次；如果还是不行，请改用「粘贴课表文字」导入。'
  }
  return message || fallback || '操作失败，请稍后重试'
}

/* ------------------------------- 会话与登录 ------------------------------- */

async function getSession() {
  try {
    const res = await cloud.auth.getSession()
    if (!res || res.error) return null
    return res.data || null
  } catch (e) {
    return null
  }
}

async function signInWithWechat(code, appid) {
  const res = await cloud.auth.signInWithWechat(code, appid)
  if (res.error) throw normalizeError(res.error, '微信登录失败，请重试')
  return res.data
}

async function sendOtp(recipient) {
  const res = await cloud.auth.sendOtp(recipient)
  if (res.error) throw normalizeError(res.error, '验证码发送失败，请重试')
  return res.data
}

async function verifyOtp(payload) {
  const res = await cloud.auth.verifyOtp(payload)
  if (res.error) throw normalizeError(res.error, '验证码校验失败，请重试')
  return res.data
}

async function signOut() {
  try {
    await cloud.auth.signOut()
  } catch (e) {
    // 登出失败不阻塞本地状态清理
  }
}

/* -------------------------------- 课程数据 -------------------------------- */

function toCourseRow(input) {
  const src = input || {}
  const row = {}
  COURSE_FIELDS.forEach(key => {
    const value = src[key]
    if (value !== undefined && value !== null && value !== '') row[key] = value
  })
  if (!row.name) row.name = '未命名课程'
  ;['weekday', 'start_section', 'end_section', 'week_start', 'week_end'].forEach(key => {
    if (row[key] !== undefined) row[key] = Number(row[key])
  })
  if (!row.week_type) row.week_type = 'all'
  return row
}

async function listCourses() {
  const res = await cloud.database
    .from('courses')
    .select('*')
    .order('weekday', { ascending: true })
    .order('start_section', { ascending: true })
  if (res.error) throw normalizeError(res.error, '课表加载失败')
  return res.data || []
}

async function createCourse(input) {
  const res = await cloud.database.from('courses').insert(toCourseRow(input)).select()
  if (res.error) throw normalizeError(res.error, '课程保存失败')
  return (res.data && res.data[0]) || null
}

async function createCourses(inputs) {
  const list = (inputs || []).map(toCourseRow).filter(Boolean)
  if (!list.length) return []
  const res = await cloud.database.from('courses').insert(list).select()
  if (res.error) throw normalizeError(res.error, '课表保存失败')
  return res.data || []
}

async function updateCourse(id, input) {
  const res = await cloud.database
    .from('courses')
    .update(toCourseRow(input))
    .eq('id', id)
    .select()
  if (res.error) throw normalizeError(res.error, '课程保存失败')
  const list = res.data || []
  if (!list.length) throw new Error('保存失败：该课程不存在或无权修改')
  return list[0]
}

async function removeCourse(id) {
  const res = await cloud.database.from('courses').delete().eq('id', id).select()
  if (res.error) throw normalizeError(res.error, '课程删除失败')
  const list = res.data || []
  if (!list.length) throw new Error('删除失败：该课程不存在或无权删除')
  return true
}

async function removeAllCourses() {
  const res = await cloud.database.from('courses').delete().neq('id', 0).select()
  if (res.error) throw normalizeError(res.error, '课表清空失败')
  return (res.data || []).length
}

/* -------------------------------- 教室数据 -------------------------------- */

async function listClassrooms() {
  const res = await cloud.database
    .from('classrooms')
    .select('*')
    .order('building', { ascending: true })
    .order('room', { ascending: true })
  if (res.error) throw normalizeError(res.error, '教室列表加载失败')
  return res.data || []
}

async function addClassroom(input) {
  const src = input || {}
  const row = {
    room: String(src.room || '').trim(),
    building: src.building ? String(src.building).trim() : '',
  }
  if (!row.room) throw new Error('请填写教室名称')
  if (src.capacity) row.capacity = Number(src.capacity)
  if (src.note) row.note = String(src.note)
  const res = await cloud.database.from('classrooms').insert(row).select()
  if (res.error) throw normalizeError(res.error, '教室添加失败')
  return (res.data && res.data[0]) || null
}

async function addClassrooms(list) {
  const rows = (list || [])
    .map(item => {
      const room = String((item && item.room) || '').trim()
      if (!room) return null
      const row = { room }
      const building = String((item && item.building) || '').trim()
      if (building) row.building = building
      if (item && item.auto_added) row.auto_added = true
      return row
    })
    .filter(Boolean)
  if (!rows.length) return []
  const res = await cloud.database.from('classrooms').insert(rows).select()
  if (res.error) throw normalizeError(res.error, '教室保存失败')
  return res.data || []
}

async function removeClassroom(id) {
  const res = await cloud.database.from('classrooms').delete().eq('id', id).select()
  if (res.error) throw normalizeError(res.error, '教室删除失败')
  const list = res.data || []
  if (!list.length) throw new Error('删除失败：该教室不存在或无权删除')
  return true
}

/* -------------------------------- 个人设置 -------------------------------- */

async function loadProfile() {
  const res = await cloud.database.from('profiles').select('*').limit(1)
  if (res.error) throw normalizeError(res.error, '设置加载失败')
  return (res.data && res.data[0]) || null
}

async function saveProfile(patch, id) {
  const payload = Object.assign({}, patch || {})
  if (id) {
    payload.updated_at = new Date().toISOString()
    const res = await cloud.database.from('profiles').update(payload).eq('id', id).select()
    if (res.error) throw normalizeError(res.error, '设置保存失败')
    const list = res.data || []
    if (!list.length) throw new Error('设置保存失败，请重试')
    return list[0]
  }
  const res = await cloud.database.from('profiles').insert(payload).select()
  if (res.error) throw normalizeError(res.error, '设置保存失败')
  return (res.data && res.data[0]) || null
}

/* -------------------------------- 导入记录 -------------------------------- */

async function addImportRecord(row) {
  const payload = {
    file_name: (row && row.file_name) || '未命名',
    file_type: (row && row.file_type) || 'text',
    file_path: (row && row.file_path) || '',
    course_count: Number((row && row.course_count) || 0),
  }
  const res = await cloud.database.from('import_records').insert(payload).select()
  if (res.error) throw normalizeError(res.error, '导入记录保存失败')
  return (res.data && res.data[0]) || null
}

async function listImportRecords(limit) {
  const res = await cloud.database
    .from('import_records')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit || 20)
  if (res.error) throw normalizeError(res.error, '导入记录加载失败')
  return res.data || []
}

/* --------------------------------- 文件存储 -------------------------------- */

async function uploadBuffer(userId, relativePath, buffer, contentType) {
  const path = cloud.storage.userPath(userId, relativePath)
  const res = await cloud.storage.upload(path, buffer, {
    contentType: contentType || 'application/octet-stream',
    upsert: false,
  })
  if (res.error) throw normalizeError(res.error, '文件上传失败')
  return Object.assign({ key: path }, res.data || {})
}

async function createSignedUrl(path, ttl) {
  const res = await cloud.storage.createSignedUrl(path, ttl || 900)
  if (res.error) throw normalizeError(res.error, '文件链接生成失败')
  const data = res.data || {}
  return data.signedUrl || data.signedURL || ''
}

/* --------------------------------- 大模型 --------------------------------- */

async function listModels() {
  const models = await cloud.llm.models.list()
  return Array.isArray(models) ? models : []
}

function pickModel(models, needImages) {
  const usable = (models || []).filter(m => m && m.enabled !== false && m.disabled !== true)
  if (!usable.length) return null
  if (needImages) {
    const vision = usable.filter(m => m.supportsImages === true && m.disabledMultimodal !== true)
    if (vision.length) {
      const plainVision = vision.filter(m => m.onlyReasoning !== true)
      return plainVision.length ? plainVision[0] : vision[0]
    }
    return null
  }
  // 课表提取是「照着表格抄成结构化数据」的活，不需要长链推理。
  // 思考模型会明显拖慢速度，思考内容还可能混进正文把 JSON 冲散，
  // 所以优先挑不带思考的模型，实在没有再用思考模型兜底。
  const plain = usable.filter(m => m.onlyReasoning !== true && m.supportsReasoning !== true)
  if (plain.length) return plain[0]
  const light = usable.filter(m => m.onlyReasoning !== true)
  if (light.length) return light[0]
  return usable[0]
}

/** 模型不支持 JSON 输出模式时会报这一类错 */
function isJsonModeError(error) {
  const text =
    String((error && error.message) || '') + ' ' + String((error && (error.code || error.type)) || '')
  if (/response_format|json_object|json mode|json schema/i.test(text)) return true
  if (/unsupported|not support|invalid/i.test(text) && /json|format/i.test(text)) return true
  return false
}

async function runStream(opts, jsonMode) {
  let text = ''
  let reasoningChars = 0
  let refusalChars = 0

  const params = {
    model: opts.model,
    messages: opts.messages,
    stream: true,
    temperature: opts.temperature === undefined ? 0.1 : opts.temperature,
  }
  if (jsonMode) params.response_format = { type: 'json_object' }
  if (opts.maxTokens) params.max_tokens = opts.maxTokens

  const stream = cloud.llm.chat.completions.create(params)
  try {
    for await (const chunk of stream) {
      const choice = chunk && chunk.choices && chunk.choices[0]
      if (!choice) continue
      const delta = choice.delta || {}
      // 思考模型的「思考过程」走 reasoning_content，绝不能混进正文：
      // 否则正文前面会多出一大段话，把后面要解析的 JSON 冲散。
      if (delta.reasoning_content) reasoningChars += String(delta.reasoning_content).length
      if (delta.refusal) refusalChars += String(delta.refusal).length
      if (delta.content) {
        text += delta.content
        if (opts.onDelta) opts.onDelta(delta.content)
      }
    }
  } catch (streamError) {
    // 网络抖动会让 SSE 提前中断（缺少结束标记）。这时已收到的内容往往仍然完整可用，
    // 直接丢弃太可惜——留给上层去尝试解析；一个字都没收到才往上抛。
    if (!text) throw streamError
    if (opts.onInterrupted) opts.onInterrupted(streamError)
  }

  return { text: text, reasoningChars: reasoningChars, refusalChars: refusalChars }
}

/**
 * 流式对话，返回完整文本。onDelta 可用于展示进度。
 * 接口本身只支持流式，所以这里始终以流的方式读取。
 */
async function streamChat(options) {
  const opts = options || {}
  let result
  try {
    result = await runStream(opts, !!opts.jsonMode)
  } catch (error) {
    if (opts.jsonMode && isJsonModeError(error)) {
      // 这个模型不认 JSON 输出模式：去掉该参数重试一次
      result = await runStream(opts, false)
    } else {
      throw error
    }
  }

  if (!result.text) {
    if (result.refusalChars) throw new Error('MODEL_REFUSED')
    if (result.reasoningChars) throw new Error('MODEL_REASONING_ONLY')
  }
  return result.text
}

module.exports = {
  cloud,
  normalizeError,
  friendlyError,
  getSession,
  signInWithWechat,
  sendOtp,
  verifyOtp,
  signOut,
  toCourseRow,
  listCourses,
  createCourse,
  createCourses,
  updateCourse,
  removeCourse,
  removeAllCourses,
  listClassrooms,
  addClassroom,
  addClassrooms,
  removeClassroom,
  loadProfile,
  saveProfile,
  addImportRecord,
  listImportRecords,
  uploadBuffer,
  createSignedUrl,
  listModels,
  pickModel,
  streamChat,
  normalizeSections: timetable.normalizeSections,
}
