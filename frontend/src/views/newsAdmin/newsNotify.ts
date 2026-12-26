import { ElMessageBox } from 'element-plus'

/**
 * 确认弹窗，用户确认时返回 true，取消或关闭返回 false。
 * danger 为不可逆操作，确认按钮用 error 色。
 */
export const confirmAction = (options: {
  title: string
  message: string
  confirmText: string
  cancelText?: string
  danger?: boolean
}) =>
  ElMessageBox.confirm(options.message, options.title, {
    customClass: `dark-message-box news-admin-message-box${options.danger ? ' is-danger' : ''}`,
    confirmButtonText: options.confirmText,
    cancelButtonText: options.cancelText ?? '取消'
  }).then(
    () => true,
    () => false
  )
