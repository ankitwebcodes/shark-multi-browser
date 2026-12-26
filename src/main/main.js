'use strict';
// One program, two roles: the profile manager, and one separate process per open profile.
const { app } = require('electron');
app.setName('Shark Browser');
app.commandLine.appendSwitch('dns-prefetch-disable');
if (process.env.SHARK_DATA) app.setPath('userData', process.env.SHARK_DATA); // used by the tests
const id = (process.argv.find((a) => a.startsWith('--shark-profile=')) || '').split('=')[1];
if (id) require('./browser').run(id); else require('./manager').run();
