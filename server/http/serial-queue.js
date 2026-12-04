/**
 * 进程内 FIFO 串行队列：前一个任务 settle 后下一个才开始执行，单个失败不中断队列。
 * 只协调本进程内的调用；跨进程写入仍由数据库事务与锁负责。
 */
export function createSerialQueue() {
  let tail = Promise.resolve();
  return {
    run(fn) {
      const task = tail.then(fn);
      tail = task.catch(() => {});
      return task;
    },
  };
}
