import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const expectedPin = '3df17fe32503405dbd25476b939d71742e11cf6c';
const expectedSnapshotSha256 = 'f48d2cba2829ddf866529488c3e6d5830292976b92c44968bf37491103d0b56d';

const pin = readFileSync('openapi.rev', 'utf8').trim();
if (pin !== expectedPin) {
  console.error(`openapi.rev must pin ${expectedPin}; found ${pin || '(empty)'}.`);
  process.exit(1);
}
const snapshot = readFileSync('openapi.json');
const digest = createHash('sha256').update(snapshot).digest('hex');
if (digest !== expectedSnapshotSha256) {
  console.error(`openapi.json does not match the approved snapshot (${digest}).`);
  process.exit(1);
}
console.log('Approved account contract snapshot matches its pin and digest.');
