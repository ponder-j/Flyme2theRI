import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { shanghaiLightPeriod } from '../src/lighting.js';

test('Shanghai daylight includes 06:00 and ends at 18:00', () => {
  for (const [utc, period] of [
    ['2026-12-07T21:59:59.999Z', 'night'],
    ['2026-12-07T22:00:00.000Z', 'day'],
    ['2026-12-08T09:59:59.999Z', 'day'],
    ['2026-12-08T10:00:00.000Z', 'night'],
    ['2026-12-08T16:00:00.000Z', 'night'],
    ['2026-07-16T04:00:00.000Z', 'day'],
  ]) {
    assert.equal(shanghaiLightPeriod(new Date(utc)), period, utc);
    assert.equal(shanghaiLightPeriod(Date.parse(utc)), period, utc);
  }
});

test('the host time zone does not change the campus clock', () => {
  const moduleUrl=new URL('../src/lighting.js',import.meta.url).href;
  const script=`import { shanghaiLightPeriod as period } from ${JSON.stringify(moduleUrl)};
    console.log(period(Date.parse('2026-07-16T22:00:00Z')), period(Date.parse('2026-07-16T10:00:00Z')));`;
  for(const zone of ['UTC','America/Los_Angeles','Pacific/Auckland']) {
    const output=execFileSync(process.execPath,['--input-type=module','-e',script],{
      env:{...process.env,TZ:zone},encoding:'utf8',windowsHide:true,
    });
    assert.equal(output.trim(),'day night',zone);
  }
});
