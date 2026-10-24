/**
 * 云服务开通时下发的 publicConfig。
 *
 * 这两个值是小程序端初始化云服务客户端的唯一来源：endpoint 是小程序专用的固定网关，
 * publishableKey 只用于标识当前应用（本身不含任何权限）。请勿改为其它域名，
 * 也不要在此处写入任何长期密钥。
 */
module.exports = {
  endpoint: 'https://mp-api.app.workbuddy.host',
  publishableKey: 'wbpk_eQ6q6HlRYCvd2RFN650MYU_e7Eh4NWYLU2dBHNcqx5UpHpGTNsCYfS1',
}
