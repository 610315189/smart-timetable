function toast(title, icon) {
  wx.showToast({
    title: String(title === undefined || title === null ? '' : title),
    icon: icon || 'none',
    duration: 2200,
  })
}

function loading(title) {
  wx.showLoading({ title: title || '处理中', mask: true })
}

function hideLoading() {
  try {
    wx.hideLoading()
  } catch (e) {
    // 忽略未展示 loading 的情况
  }
}

function confirm(content, title) {
  return new Promise(resolve => {
    wx.showModal({
      title: title || '提示',
      content: String(content || ''),
      confirmText: '确定',
      cancelText: '取消',
      success(res) {
        resolve(!!res.confirm)
      },
      fail() {
        resolve(false)
      },
    })
  })
}

function alert(content, title) {
  return new Promise(resolve => {
    wx.showModal({
      title: title || '提示',
      content: String(content || ''),
      showCancel: false,
      confirmText: '知道了',
      complete() {
        resolve()
      },
    })
  })
}

module.exports = { toast, loading, hideLoading, confirm, alert }
