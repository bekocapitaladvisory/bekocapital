const fs = require('fs');
const j = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const d = j.data || (j.result && j.result.data);
fs.writeFileSync(process.argv[3], Buffer.from(d, 'base64'));
