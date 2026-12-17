// Electron 26 embeds Node 18.16.1's 2023 trust store. Only ship the build
// runtime's bundled Mozilla roots, never the builder's local or extra CAs.
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { rootCertificates } = require('node:tls');

writeFileSync(
  join(__dirname, '../dist/main/main/modules/public-roots.pem'),
  rootCertificates.join('\n') + '\n'
);
