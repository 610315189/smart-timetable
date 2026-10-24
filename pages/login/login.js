const store = require('../../utils/store')
const ui = require('../../utils/ui')

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

Page({
  data: {
    email: '',
    code: '',
    password: '',
    sending: false,
    submitting: false,
    wechatLoading: false,
    countdown: 0,
    error: '',
  },

  pending: null,
  timer: null,

  onLoad() {
    store.getSession().then(session => {
      if (session) this.enterApp(session)
    })
  },

  onUnload() {
    if (this.timer) clearInterval(this.timer)
  },

  enterApp(session) {
    getApp().setSession(session)
    wx.reLaunch({ url: '/pages/index/index' })
  },

  onWechatLogin() {
    if (this.data.wechatLoading) return
    this.setData({ wechatLoading: true, error: '' })
    wx.login({
      success: async res => {
        try {
          const appid = wx.getAccountInfoSync().miniProgram.appId
          const session = await store.signInWithWechat(res.code, appid)
          this.setData({ wechatLoading: false })
          this.enterApp(session)
        } catch (error) {
          console.error(
            '[智能课表] 微信登录失败',
            JSON.stringify({ stage: 'wechat-login-handler', message: error && error.message })
          )
          this.setData({
            wechatLoading: false,
            error: (error && error.message) || '微信登录失败，请重试',
          })
        }
      },
      fail: err => {
        console.error(
          '[智能课表] wx.login 调用失败',
          JSON.stringify({ stage: 'wx.login', message: err && err.errMsg })
        )
        this.setData({
          wechatLoading: false,
          error: '无法获取微信登录凭证，请稍后重试',
        })
      },
    })
  },

  onEmailInput(e) {
    this.setData({ email: e.detail.value, error: '' })
  },

  onCodeInput(e) {
    this.setData({ code: e.detail.value })
  },

  onPasswordInput(e) {
    this.setData({ password: e.detail.value })
  },

  startCountdown() {
    let seconds = 60
    this.setData({ countdown: seconds })
    this.timer = setInterval(() => {
      seconds -= 1
      if (seconds <= 0) {
        clearInterval(this.timer)
        this.timer = null
        this.setData({ countdown: 0 })
      } else {
        this.setData({ countdown: seconds })
      }
    }, 1000)
  },

  async onSendCode() {
    const email = String(this.data.email || '').trim()
    if (!EMAIL_RE.test(email)) {
      this.setData({ error: '请输入正确的邮箱地址' })
      return
    }
    if (this.data.sending || this.data.countdown > 0) return
    this.setData({ sending: true, error: '' })
    try {
      const data = await store.sendOtp({ email })
      this.pending = {
        email,
        verificationId: data.verificationId,
        isExistingUser: data.isExistingUser,
      }
      this.setData({ sending: false })
      this.startCountdown()
      ui.toast('验证码已发送，请查收邮件')
    } catch (error) {
      this.setData({ sending: false, error: store.friendlyError(error, '验证码发送失败') })
    }
  },

  async onSubmit() {
    const email = String(this.data.email || '').trim()
    const code = String(this.data.code || '').trim()
    const pending = this.pending
    if (!pending || pending.email !== email) {
      this.setData({ error: '请先获取当前邮箱的验证码' })
      return
    }
    if (!code) {
      this.setData({ error: '请输入邮箱收到的验证码' })
      return
    }
    if (!pending.isExistingUser && String(this.data.password || '').length < 6) {
      this.setData({ error: '首次登录请设置一个至少 6 位的密码' })
      return
    }
    if (this.data.submitting) return
    this.setData({ submitting: true, error: '' })
    const payload = {
      email: pending.email,
      verificationId: pending.verificationId,
      isExistingUser: pending.isExistingUser,
      token: code,
    }
    if (!pending.isExistingUser) payload.password = String(this.data.password || '')
    try {
      const session = await store.verifyOtp(payload)
      this.pending = null
      this.setData({ submitting: false })
      this.enterApp(session)
    } catch (error) {
      this.setData({ submitting: false, error: store.friendlyError(error, '登录失败，请检查验证码') })
    }
  },
})
