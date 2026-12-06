import { test, expect, openDashboard } from './fixtures.js';


async function seedCompletedTask(dashboard, title = '总结用任务') {
  await dashboard.getByLabel('记录一个新事项').fill(title);
  await dashboard.locator('#quick-add-date').selectOption('today');
  await dashboard.getByRole('button', { name: '记录', exact: true }).click();
  await dashboard.getByRole('checkbox', { name: /^完成任务：/ }).first().click();
}

async function configureAi(dashboard, overrides = {}) {
  const result = await dashboard.evaluate(async (nextAi) => {
    const stored = await chrome.storage.local.get('settings');
    const settings = stored.settings ?? {};
    await chrome.storage.local.set({
      settings: {
        ...settings,
        aiSummary: {
          enabled: true,
          protocol: 'openai',
          baseUrl: 'https://api.example.com/v1',
          model: 'demo-model',
          apiKey: 'local-test',
          systemPrompt: '',
          ...nextAi,
        },
      },
    });
    return true;
  }, overrides);
  expect(result).toBe(true);
}

test('未配置 AI 时总结页引导到设置，预设可以自动填充并保存', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await seedCompletedTask(dashboard);
  await dashboard.getByRole('button', { name: '总结', exact: true }).click();

  const card = dashboard.locator('[data-ai-card]');
  await expect(card).toContainText('WorkTodo 不内置模型');
  await expect(card.getByRole('button', { name: '配置 AI 总结', exact: true })).toBeVisible();

  await card.getByRole('button', { name: '配置 AI 总结', exact: true }).click();
  await expect(dashboard.locator('#page-title')).toHaveText('设置');
  await expect(dashboard.locator('#ai-heading')).toBeVisible();
  await expect(dashboard.locator('[data-ai-enabled]')).toBeChecked({ checked: false });

  await dashboard.getByLabel('服务预设').selectOption('deepseek');
  await expect(dashboard.locator('[data-ai-model]')).toHaveValue('deepseek-chat');
  await expect(dashboard.locator('[data-ai-base-url]')).toHaveValue('https://api.deepseek.com/v1');
  await expect(dashboard.locator('[data-ai-message]')).toContainText('请补充 API Key 后保存');

  await dashboard.getByRole('button', { name: '保存配置', exact: true }).click();
  await expect(dashboard.locator('[data-ai-message]')).toContainText('已保存');
  await expect(dashboard.locator('[data-ai-state]')).toHaveText('未启用');

  const saved = await dashboard.evaluate(async () => {
    const stored = await chrome.storage.local.get('settings');
    return stored.settings?.aiSummary ?? null;
  });
  expect(saved).toMatchObject({
    enabled: false,
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  });

  await dashboard.getByRole('button', { name: '总结', exact: true }).click();
  await expect(dashboard.locator('[data-ai-card]')).toContainText('WorkTodo 不内置模型');
});

test('已启用但未授权时，生成 AI 总结给出可恢复的错误和设置入口', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await seedCompletedTask(dashboard);
  await configureAi(dashboard);
  await dashboard.reload();
  await dashboard.getByRole('button', { name: '总结', exact: true }).click();

  const card = dashboard.locator('[data-ai-card]');
  await expect(card.getByRole('button', { name: '生成 AI 总结', exact: true })).toBeVisible();
  await card.getByRole('button', { name: '生成 AI 总结', exact: true }).click();

  await expect(card.getByRole('alert')).toContainText('还没有授权访问这个 AI 服务地址');
  await expect(card.getByRole('button', { name: '检查 AI 设置', exact: true })).toBeVisible();
  await card.getByRole('button', { name: '检查 AI 设置', exact: true }).click();
  await expect(dashboard.locator('#ai-heading')).toBeVisible();
});

test('已授权时可以在设置中测试 AI 连接', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.addInitScript(() => {
    try {
      chrome.permissions.contains = async () => true;
      chrome.permissions.request = async () => true;
    } catch {
      // 浏览器不允许改写时，下面的断言会暴露真实错误。
    }
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('api.example.com')) {
        return new Response(JSON.stringify({
          model: 'demo-model',
          choices: [{ message: { content: '连接正常。' } }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(url, init);
    };
  });
  await configureAi(dashboard);
  await dashboard.reload();
  await dashboard.getByRole('button', { name: '设置', exact: true }).click();

  await dashboard.getByRole('button', { name: '测试连接', exact: true }).click();
  await expect(dashboard.locator('[data-ai-message]')).toContainText('连接成功');
});

test('已授权时生成 AI 总结并支持复制', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.addInitScript(() => {
    try {
      chrome.permissions.contains = async () => true;
    } catch {
      // 浏览器不允许改写时，下面的断言会暴露真实错误。
    }
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('api.example.com')) {
        return new Response(JSON.stringify({
          model: 'demo-model',
          choices: [{ message: { content: '本周完成了 1 件事。\n\n- 总结用任务：按计划推进。' } }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(url, init);
    };
  });
  await configureAi(dashboard);
  await dashboard.reload();
  await seedCompletedTask(dashboard, 'AI 总结任务');
  await dashboard.getByRole('button', { name: '总结', exact: true }).click();

  const card = dashboard.locator('[data-ai-card]');
  await card.getByRole('button', { name: '生成 AI 总结', exact: true }).click();
  const text = card.locator('[data-ai-text]');
  await expect(text).toContainText('本周完成了 1 件事');
  await expect(text.locator('li')).toContainText('总结用任务');
  await expect(card).toContainText('由 demo-model 生成');

  await dashboard.evaluate(() => {
    window.__copiedSummary = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value) => {
          window.__copiedSummary = value;
        },
        readText: async () => {
          throw new Error('不应读取剪贴板');
        },
      },
    });
  });
  await card.getByRole('button', { name: '复制', exact: true }).click();
  await expect.poll(() => dashboard.evaluate(() => window.__copiedSummary)).toContain('本周完成了 1 件事');
});
