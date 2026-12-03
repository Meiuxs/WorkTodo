const BUSY_DELAYS = [50, 150, 350];

export function isBusyError(error) {
  if (!error) return false;
  if (error.code === 'SQLITE_BUSY') return true;
  if (Number.isInteger(error.errcode) && (error.errcode & 0xff) === 5) return true;
  return /SQLITE_BUSY|database is locked/i.test(error.message ?? '');
}

export async function withBusyRetry(fn, delays = BUSY_DELAYS) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      if (!isBusyError(error) || attempt >= delays.length) {
        if (isBusyError(error)) {
          const busy = new Error('数据库正忙，请稍后重试');
          busy.name = 'BusyError';
          busy.cause = error;
          throw busy;
        }
        throw error;
      }
      const delay = delays[attempt] + Math.floor(Math.random() * 40);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
