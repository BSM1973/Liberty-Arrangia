/* Build-time data only: the native audio callback never executes JavaScript. */
const fs = require('node:fs');
const path = require('node:path');
require('../src/data.js');
require('../src/model.js');
require('../src/score.js');
require('../src/native-session.js');
const A = globalThis.Arrangia;
const state = A.createInitialState();
const score = A.compileNativeScore(state);
const destination = path.resolve(__dirname, '../native/generated/default_session.json');
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.writeFileSync(destination, JSON.stringify({ version: 1, state, score }) + '\n');
console.log('Prepared native default session: ' + score.bars.length + ' bars, ' + score.bars.reduce((sum, bar) => sum + bar.events.length, 0) + ' note events.');
