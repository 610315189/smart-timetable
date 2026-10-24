// WorkBuddy 云服务 SDK 的小程序构建产物（官方 miniprogram_dist，自包含、无外部依赖）。
// 直接内置在项目里，无需构建 npm，编译上传即可运行。
const { createMiniProgramWorkBuddyCloud } = require('../libs/workbuddy-cloud-sdk.miniprogram.js')
const { createDiagnosticWx } = require('./workbuddy-cloud-diagnostics')
const publicConfig = require('./public-config')

const cloud = createMiniProgramWorkBuddyCloud({
  endpoint: publicConfig.endpoint,
  publishableKey: publicConfig.publishableKey,
  wx: createDiagnosticWx(wx),
})

module.exports = { cloud }
