// Load the same modules as the classic worker in VM-based UI tests.
const fs = require('node:fs');
module.exports = ['step', 'icp', 'measurements', 'datum', 'core', 'heatmap', 'signed']
  .map((name) => fs.readFileSync(name + '.mjs', 'utf8').replace(/^import .*$/gm, ''))
  .join('\n');
