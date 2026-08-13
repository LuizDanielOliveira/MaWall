const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function readJsonIfExists(targetPath) {
  try {
    return JSON.parse(fs.readFileSync(targetPath, 'utf8'));
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

function writeJsonAtomic(targetPath, value) {
  const directory = path.dirname(targetPath);
  fs.mkdirSync(directory, { recursive: true });
  const temporaryPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;

  try {
    fs.writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    });
    fs.renameSync(temporaryPath, targetPath);
  } finally {
    try {
      fs.unlinkSync(temporaryPath);
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
    }
  }
}

function updateJsonAtomic(targetPath, update) {
  const current = readJsonIfExists(targetPath);
  const next = update(current);
  writeJsonAtomic(targetPath, next);
  return next;
}

module.exports = {
  readJsonIfExists,
  updateJsonAtomic,
  writeJsonAtomic,
};
