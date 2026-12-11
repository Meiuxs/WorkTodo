export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function showToast(element, message, { duration = 5000 } = {}) {
  element.textContent = message;
  element.hidden = false;
  clearTimeout(element._toastTimer);
  element._toastTimer = setTimeout(() => { element.hidden = true; }, duration);
}

export function runViewAction(action, { signal = null, onError = () => {} } = {}) {
  if (signal?.aborted) return Promise.resolve();
  return Promise.resolve()
    .then(action)
    .catch((error) => {
      if (signal?.aborted || error?.name === 'AbortError') return;
      return Promise.resolve()
        .then(() => onError(error))
        .catch(() => {});
    });
}

export function restoreFocus(element) {
  element?.focus();
}

/* 多字段表单里回车只结束当前输入，不提交表单。
   浏览器对隐式提交会同时在默认按钮上补发 click，单靠按钮点击标记拦不住；
   在 keydown 阶段拦住文本类输入的回车，才能避免弹窗被意外关闭。 */
export function preventEnterSubmit(form) {
  form.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    const target = event.target;
    if (target?.tagName !== 'INPUT') return;
    if (['checkbox', 'radio', 'file', 'button', 'submit'].includes(target.type)) return;
    event.preventDefault();
  });
}
