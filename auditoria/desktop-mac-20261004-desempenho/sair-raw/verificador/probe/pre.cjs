'use strict';
const fs = require('node:fs');
let ok = 'no';
try { const e = require('electron'); ok = typeof e.app + ' ' + typeof e.dialog + ' ' + typeof e.BaseWindow; } catch (err) { ok = 'erro: ' + err.message; }
fs.appendFileSync(process.env.V_LOG, 'pre: require electron -> ' + ok + '; listeners=' + process.listenerCount('uncaughtException') + '\n');
try { require('electron').app.setPath('userData', process.env.V_UD); fs.appendFileSync(process.env.V_LOG, 'pre: setPath ok\n'); } catch (err) { fs.appendFileSync(process.env.V_LOG, 'pre: setPath erro ' + err.message + '\n'); }
