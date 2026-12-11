const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const SUM_LINE_PATTERN = /^([0-9a-f]{64})  (.+)$/;

export function artifactFileNames(version) {
  return {
    extension: `WorkTodo-v${version}.zip`,
    server: `WorkTodo-Server-v${version}.zip`,
    npm: `worktodo-v${version}.tgz`,
  };
}

export function archiveFileNames(version) {
  return [...Object.values(artifactFileNames(version)), 'SHA256SUMS', 'build-info.json'];
}

export function formatSha256Sums(entries) {
  const lines = entries.map(({ name, sha256 }) => {
    if (!SHA256_PATTERN.test(sha256)) {
      throw new Error(`SHA256SUMS 哈希格式无效：${name}`);
    }
    return `${sha256}  ${name}`;
  });
  if (lines.length === 0) {
    throw new Error('SHA256SUMS 不能为空');
  }
  return `${lines.join('\n')}\n`;
}

export function parseSha256Sums(text) {
  const entries = [];
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const match = SUM_LINE_PATTERN.exec(line);
    if (match === null) {
      throw new Error(`SHA256SUMS 格式无效：${line}`);
    }
    entries.push({ name: match[2], sha256: match[1] });
  }
  if (entries.length === 0) {
    throw new Error('SHA256SUMS 格式无效：文件为空');
  }
  return entries;
}
