const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const SUM_LINE_PATTERN = /^([0-9a-f]{64})  (.+)$/;
const SEMANTIC_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

export function assertSemanticVersion(version) {
  if (!SEMANTIC_VERSION_PATTERN.test(version)) {
    throw new Error(`版本号必须是三段式语义化版本：${version}`);
  }
  return version;
}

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
  for (const line of text.replaceAll('\r\n', '\n').split('\n')) {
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

export function archiveMatches({ version, entries, sums, buildInfo, files }) {
  const expectedEntries = archiveFileNames(version).sort();
  const actualEntries = [...entries].sort();
  if (actualEntries.length !== expectedEntries.length
    || !expectedEntries.every((name, index) => actualEntries[index] === name)) {
    return false;
  }

  const artifactNames = Object.values(artifactFileNames(version));
  if (sums.length !== artifactNames.length
    || !artifactNames.every((name) => sums.some((entry) => entry.name === name))) {
    return false;
  }
  if (buildInfo === null || typeof buildInfo !== 'object' || buildInfo.version !== version) {
    return false;
  }
  if (!Array.isArray(buildInfo.files) || buildInfo.files.length !== artifactNames.length) {
    return false;
  }

  return artifactNames.every((name) => {
    const actual = files.find((file) => file.name === name);
    if (actual === undefined) return false;
    const sum = sums.find((entry) => entry.name === name);
    if (sum.sha256 !== actual.sha256) return false;
    const info = buildInfo.files.find((entry) => entry.name === name);
    return info !== undefined && info.sha256 === actual.sha256 && info.size === actual.size;
  });
}
