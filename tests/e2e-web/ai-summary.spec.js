import http from 'node:http';

import { test, expect } from './fixtures.js';

async function startStubAi() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (req.method === 'GET' && req.url.includes('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'stub-model' }, { id: 'stub-model-2' }] }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        model: 'stub-model',
        choices: [{ message: { content: '本周完成了 1 件事。\n\n- 完成 Web AI 联调：服务器代理正常。' } }],
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    port,
    calls,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('Web 端 AI 设置由服务器保存密钥并经代理生成总结', async ({ page, webApp }) => {
  const stub = await startStubAi();
  const responseBodies = [];
  page.on('response', async (response) => {
    if (response.url().includes('/api/v1/data')) {
      responseBodies.push(await response.text().catch(() => ''));
    }
  });

  try {
    await page.goto(`${webApp.url}dashboard/#/settings`);
    await expect(page.locator('#ai-heading')).toBeVisible();
    await page.locator('[data-ai-model]').fill('stub-model');
    await page.locator('[data-ai-base-url]').fill(`http://127.0.0.1:${stub.port}/v1`);
    await page.locator('[data-ai-key]').fill('testkey123');
    await page.locator('[data-ai-enabled]').check();
    await page.getByRole('button', { name: '保存配置', exact: true }).click();
    await expect(page.locator('[data-ai-message]')).toContainText('已保存');
    await expect(page.locator('[data-ai-state]')).toHaveText('已启用 · OpenAI 兼容');

    // 刷新后只显示“已保存”，输入框不回填明文 Key。
    await page.reload();
    await expect(page.locator('[data-ai-key]')).toHaveValue('');
    await expect(page.locator('[data-ai-key]')).toHaveAttribute('placeholder', '已保存，留空保持不变');
    await expect(page.locator('[data-ai-clear-key]')).toBeVisible();

    // 保存后的设置响应不能包含明文 Key。
    expect(responseBodies.some((body) => body.includes('testkey123'))).toBe(false);

    await page.goto(`${webApp.url}dashboard/#/today`);
    await page.fill('#quick-add-title', 'Web AI 联调任务');
    await page.selectOption('#quick-add-date', 'today');
    await page.click('#quick-add button[type="submit"]');
    await page.getByRole('checkbox', { name: /^完成任务：/ }).first().click();

    await page.goto(`${webApp.url}dashboard/#/history`);
    const card = page.locator('[data-ai-card]');
    await card.getByRole('button', { name: '生成 AI 总结', exact: true }).click();
    await expect(card.locator('[data-ai-text]')).toContainText('完成 Web AI 联调');
    await expect(card).toContainText('由 stub-model 生成');

    expect(stub.calls).toHaveLength(1);
    expect(stub.calls[0].url).toBe('/v1/chat/completions');
    expect(stub.calls[0].headers.authorization).toBe('Bearer testkey123');
    const request = JSON.parse(stub.calls[0].body);
    expect(request.model).toBe('stub-model');
    expect(JSON.stringify(request.messages)).toContain('Web AI 联调任务');
    expect(await page.content()).not.toContain('testkey123');
  } finally {
    await stub.close();
  }
});

test('内网 AI 设置支持预设、多种鉴权方式与模型发现', async ({ page, webApp }) => {
  const stub = await startStubAi();
  try {
    await page.goto(`${webApp.url}dashboard/#/settings`);
    await expect(page.locator('#ai-heading')).toBeVisible();

    // 预设同时填写协议、地址、模型和鉴权默认值。
    await page.locator('[data-ai-preset]').selectOption('anthropic');
    await expect(page.locator('[data-ai-protocol]')).toHaveValue('anthropic');
    await expect(page.locator('[data-ai-base-url]')).toHaveValue('https://api.anthropic.com/v1');
    await expect(page.locator('[data-ai-model]')).toHaveValue('claude-sonnet-5-5');
    await expect(page.locator('[data-ai-auth-mode]')).toHaveValue('header');
    await expect(page.locator('[data-ai-auth-header]')).toHaveValue('x-api-key');

    // 不同鉴权方式显示对应字段；不鉴权时隐藏请求头与值前缀。
    await page.locator('[data-ai-auth-mode]').selectOption('none');
    await expect(page.locator('[data-ai-auth-name-field]')).toBeHidden();
    await expect(page.locator('[data-ai-auth-prefix-field]')).toBeHidden();
    await page.locator('[data-ai-auth-mode]').selectOption('bearer');
    await expect(page.locator('[data-ai-auth-header]')).toHaveValue('Authorization');
    await expect(page.locator('[data-ai-auth-prefix]')).toHaveValue('Bearer ');

    // 指向本机内网模型后获取模型列表，并自动填入第一个模型。
    await page.locator('[data-ai-protocol]').selectOption('openai');
    await page.locator('[data-ai-base-url]').fill(`http://127.0.0.1:${stub.port}/v1`);
    await page.locator('[data-ai-model]').fill('');
    await page.getByRole('button', { name: '获取模型列表', exact: true }).click();
    await expect(page.locator('[data-ai-message]')).toContainText('已获取 2 个模型');
    await expect(page.locator('[data-ai-model]')).toHaveValue('stub-model');
    await expect(page.locator('datalist#ai-model-options option')).toHaveCount(2);

    expect(stub.calls).toHaveLength(1);
    expect(stub.calls[0].method).toBe('GET');
    expect(stub.calls[0].url).toBe('/v1/models');
  } finally {
    await stub.close();
  }
});
