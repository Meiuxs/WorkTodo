/* “结束今天”只做一次选择，写入交给 app：
   视图层关心的是文案和焦点，不重复实现顺延、撤销与变更广播。 */
export function createDayClose({ dialog }) {
  if (dialog === null) return { open: async () => null, close: () => {} };
  const form = dialog.querySelector('[data-day-close-form]');
  const summary = dialog.querySelector('[data-day-close-summary]');
  const overdueHint = dialog.querySelector('[data-day-close-overdue]');
  const postpone = dialog.querySelector('[data-day-close-postpone]');
  const firstThing = dialog.querySelector('[data-day-close-first]');
  const submit = dialog.querySelector('[data-day-close-submit]');
  let resolveChoice = null;

  function finish(choice) {
    const resolve = resolveChoice;
    resolveChoice = null;
    if (dialog.open) dialog.close();
    resolve?.(choice);
  }

  dialog.addEventListener('close', () => finish(null));
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    finish(null);
  });
  dialog.querySelector('[data-day-close-close]').addEventListener('click', () => finish(null));
  dialog.querySelector('[data-day-close-cancel]').addEventListener('click', () => finish(null));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    finish({ postpone: postpone.checked, firstThing: firstThing.value.trim() });
  });

  return {
    open({ completedCount = 0, plannedCount = 0, overdueCount = 0 } = {}) {
      finish(null);
      summary.textContent = plannedCount === 0
        ? `今天完成了 ${completedCount} 项，没有未完成的任务。`
        : `今天完成了 ${completedCount} 项，还有 ${plannedCount} 项未完成。`;
      overdueHint.hidden = overdueCount === 0;
      overdueHint.textContent = overdueCount === 0
        ? ''
        : `另有 ${overdueCount} 项逾期任务继续留在逾期列表，不会顺延。`;
      form.reset();
      postpone.checked = plannedCount > 0;
      postpone.closest('.check-field').hidden = plannedCount === 0;
      dialog.showModal();
      submit.focus();
      return new Promise((resolve) => { resolveChoice = resolve; });
    },
    close() { finish(null); },
  };
}
