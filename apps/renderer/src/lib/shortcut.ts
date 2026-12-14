/** 快捷键处理同时接受 Ctrl 和 Meta，提示使用当前平台的惯例。 */
export const modifier = window.inkframe?.platform === 'darwin' ? '⌘' : 'Ctrl';
