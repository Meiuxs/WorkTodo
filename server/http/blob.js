export function decodeBlob(value) {
  if (value?.__worktodoBlob !== true) return value;
  return new Blob([Buffer.from(value.base64, 'base64')], { type: value.mimeType ?? '' });
}

export async function encodeBlob(blob) {
  if (!(blob instanceof Blob)) return blob;
  return {
    __worktodoBlob: true,
    mimeType: blob.type,
    base64: Buffer.from(await blob.arrayBuffer()).toString('base64'),
  };
}

export function decodeCommandArgs(repo, method, args) {
  if (repo !== 'resources' || !['create', 'update'].includes(method)) return args;
  return args.map((arg, index) => (
    index === 0 && arg !== null && typeof arg === 'object' && arg.blob != null
      ? { ...arg, blob: decodeBlob(arg.blob) }
      : arg
  ));
}

export async function encodeCommandResult(repo, method, result) {
  if (repo !== 'resources' || result === null || result === undefined) return result;
  if (['create', 'update', 'get'].includes(method)) {
    return result.blob instanceof Blob ? { ...result, blob: await encodeBlob(result.blob) } : result;
  }
  if (method === 'listForTask') {
    return Promise.all(result.map(async (item) => (
      item.blob instanceof Blob ? { ...item, blob: await encodeBlob(item.blob) } : item
    )));
  }
  return result;
}
