import assert from 'node:assert/strict';
import test from 'node:test';
import { readUiReviewOptions } from '../scripts/ui-review-options.mjs';

test('northgate review worlds separate baseline, walkthrough and handoff data', () => {
  const rooms = ['before','after','play'].map(phase => readUiReviewOptions(['--northgate',phase]));
  assert.deepEqual(rooms.map(room=>room.sessionName), ['northgate-before','northgate-after','northgate-play']);
  assert(rooms.every(room=>room.artReview && room.mapVersion === '1.1.2'));
  assert.throws(()=>readUiReviewOptions(['--northgate','../worlds']));
});

test('default session and existing first art review retain their original data roots', () => {
  assert.equal(readUiReviewOptions([]).sessionName, 'ui-local-session');
  assert.equal(readUiReviewOptions([]).mapVersion, '1.1.0');
  assert.equal(readUiReviewOptions(['--art-review']).sessionName, 'ui-art-session');
  assert.equal(readUiReviewOptions([], { defaultArtReview: true }).mapVersion, '1.1.1');
});

test('a named city run keeps its World and evidence separate without changing its map archive', () => {
  assert.equal(readUiReviewOptions(['--city','play','--run','slim']).sessionName, 'city-play-slim');
  assert.equal(readUiReviewOptions(['--city','check','--run','slim']).archiveDirectory, 'city-2d-package');
  assert.equal(readUiReviewOptions(['--city','play']).sessionName, 'city-play');
  for (const args of [['--run','slim'], ['--city','check','--run','../play']]) assert.throws(() => readUiReviewOptions(args));
});

test('a second art candidate has a separate World, browser profile and archive directory', () => {
  const next = readUiReviewOptions(['--art-version', '1.1.2', '--interactive']);
  assert.equal(next.sessionName, 'ui-art-session-1.1.2');
  assert.equal(next.archiveDirectory, 'art-map-slice-v2');
  assert.equal(next.artReview, true);
  assert.equal(next.interactive, true);
  assert.notEqual(next.sessionName, readUiReviewOptions(['--art-review']).sessionName);
});

test('unknown versions, traversal, published version reuse and malformed arguments fail closed', () => {
  for (const version of ['1.1.0', '1.1.99', '../ui-art-session', '', '1.1.2/../data']) {
    assert.throws(() => readUiReviewOptions(['--art-version', version]));
  }
  assert.throws(() => readUiReviewOptions(['--art-version']));
  assert.throws(() => readUiReviewOptions(['--unknown']));
});

test('every integrated room uses the frozen 2D map and separates review data from handoff', () => {
  for (const phase of ['play','check','workbench']) {
    const review = readUiReviewOptions(['--city',phase,'--run','flat']);
    assert.equal(review.mapVersion, '1.1.2');
    assert.equal(review.sessionName, 'city-' + phase + '-flat');
    assert.equal(review.archiveDirectory, 'city-2d-package');
  }
  assert.throws(() => readUiReviewOptions(['--city','play', '--art-version', '1.1.1']));
  assert.throws(() => readUiReviewOptions(['--northgate','before', '--art-version', '1.1.1']));
});

test('city candidate rooms need an explicit run and never use the previous archive', () => {
  for (const phase of ['check', 'play', 'workbench']) {
    const options = ['--city', phase, '--art-version', '1.1.3'];
    assert.throws(() => readUiReviewOptions(options), /isolated/);
    const room = readUiReviewOptions([...options, '--run', 'afterart']);
    assert.equal(room.mapVersion, '1.1.3');
    assert.equal(room.archiveDirectory, 'city-2d-package-113');
    assert.equal(room.sessionName, 'city-' + phase + '-afterart');
  }
  for (const version of ['1.1.0','1.1.1','1.1.6','1.1.3/../data','__proto__']) {
    assert.throws(() => readUiReviewOptions(['--city','check','--run','test','--art-version',version]));
  }
  assert.throws(() => readUiReviewOptions(['--art-version','1.1.3']));
});

test('the city-wide release has its own archive and named room for each mode', () => {
  for (const phase of ['check','play','workbench']) {
    const args = ['--city',phase,'--art-version','1.1.4'];
    assert.throws(() => readUiReviewOptions(args), /isolated/);
    const options = readUiReviewOptions([...args,'--run','atlas114']);
    assert.equal(options.sessionName,'city-' + phase + '-atlas114');
    assert.equal(options.archiveDirectory,'city-2d-package-114');
    assert.equal(options.mapVersion,'1.1.4');
  }
  assert.throws(() => readUiReviewOptions(['--art-version','1.1.4']));
});

test('quarter art requires a named isolated run and leaves prior city archives untouched', () => {
  for (const phase of ['check','play','workbench']) {
    const args = ['--city',phase,'--art-version','1.1.5'];
    assert.throws(() => readUiReviewOptions(args), /isolated/);
    const options = readUiReviewOptions([...args,'--run','quarters']);
    assert.equal(options.sessionName,'city-' + phase + '-quarters');
    assert.equal(options.archiveDirectory,'city-2d-package-115');
    assert.equal(options.mapVersion,'1.1.5');
  }
  assert.throws(() => readUiReviewOptions(['--art-version','1.1.5']));
});
