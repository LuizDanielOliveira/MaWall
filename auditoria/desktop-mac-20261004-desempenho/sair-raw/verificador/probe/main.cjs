'use strict';
const { app } = require('electron');
require('node:fs').appendFileSync(process.env.V_LOG, 'main loaded; listeners=' + process.listenerCount('uncaughtException') + '\n');
app.whenReady().then(() => { require('node:fs').appendFileSync(process.env.V_LOG, 'ready userData=' + app.getPath('userData') + ' logs=' + app.getPath('logs') + '\n'); app.quit(); });
