import assert from 'node:assert/strict';
import test from 'node:test';

import { createSerialQueue } from '../../server/http/serial-queue.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('任务按调用顺序串行执行（FIFO）', async () => {
  const queue = createSerialQueue();
  const order = [];

  const first = queue.run(async () => {
    order.push('start:1');
    await delay(5);
    order.push('end:1');
    return 1;
  });
  const second = queue.run(async () => {
    order.push('start:2');
    order.push('end:2');
    return 2;
  });

  assert.deepEqual(await Promise.all([first, second]), [1, 2]);
  assert.deepEqual(order, ['start:1', 'end:1', 'start:2', 'end:2']);
});

test('前一个任务失败不阻断后续任务，调用方分别拿到 resolve/reject', async () => {
  const queue = createSerialQueue();
  const order = [];

  const failed = queue.run(async () => {
    order.push('start:failed');
    throw new Error('队列任务失败');
  });
  const succeeded = queue.run(async () => {
    order.push('start:succeeded');
    return 'ok';
  });

  await assert.rejects(() => failed, /队列任务失败/);
  assert.equal(await succeeded, 'ok');
  assert.deepEqual(order, ['start:failed', 'start:succeeded']);
});
