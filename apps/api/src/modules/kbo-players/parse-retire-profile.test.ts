import assert from 'node:assert/strict';
import { parseRetireProfileHtml } from './parse-retire-profile.js';

const html = `
<img id="cphContents_cphContents_cphContents_ucRetireInfo_imgProgile" onerror="this.src=&#39;//x/no-Image.png&#39;" src="//6ptotvmi5753.edge.naverncp.com/KBO_IMAGE/person/middle/2023/51463.jpg" alt="피렐라" />
<span id="cphContents_cphContents_cphContents_ucRetireInfo_lblBackNo">No.63</span>
`;

assert.deepEqual(parseRetireProfileHtml(html), {
  profileImageUrl:
    'https://6ptotvmi5753.edge.naverncp.com/KBO_IMAGE/person/middle/2023/51463.jpg',
  backNumber: '63',
});

assert.deepEqual(
  parseRetireProfileHtml(
    '<img id="x_imgProgile" src="//6ptotvmi5753.edge.naverncp.com/KBO_IMAGE/person/middle/no-Image.png" />',
  ),
  { profileImageUrl: null, backNumber: null },
);
