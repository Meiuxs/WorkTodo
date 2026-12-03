const entry = globalThis.chrome?.runtime?.id ? './main-extension.js' : '../web/main.js';
import(entry).catch((error) => {
  console.error('工作台启动失败', error);
  const message = document.querySelector('#toast');
  if (message !== null) {
    message.textContent = '工作台没有加载成功，请刷新页面重试。';
    message.hidden = false;
  }
});
