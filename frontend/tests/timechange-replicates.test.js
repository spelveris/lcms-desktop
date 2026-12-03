const test = require('node:test');
const assert = require('node:assert/strict');
const { aggregate } = require('../js/timechange-replicates.js');

function run(path, intensities, x = [0, 1, 2], extra = {}) {
  return { path, name: `${path}.D`, times: x, mz: x, intensities, status: 'ok', ...extra };
}

function close(actual, expected, tolerance = 1e-12) {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= tolerance,
    `${value} differs from ${expected[index]} at ${index}`));
}

test('explicitly groups three different filenames and calculates pointwise sample SD', () => {
  const spectra = [run('/Monday_control', [1, 2, 3]), run('/instrument_B_47', [3, 4, 5]),
    run('/unrelated_filename', [5, 6, 7])];
  const assignments = Object.fromEntries(spectra.map((spectrum) => [spectrum.path, '  Control  ']));
  const { traces: [trace], groups: [group] } = aggregate(spectra, assignments, 'eic');
  assert.equal(trace.label, 'Control (n=3)');
  assert.equal(trace.groupName, 'Control');
  assert.equal(trace.replicateCount, 3);
  assert.equal(trace.requestedReplicates, 3);
  assert.deepEqual(trace.x, [0, 1, 2]);
  assert.deepEqual(trace.intensities, [3, 4, 5]);
  assert.deepEqual(trace.sd, [2, 2, 2]); // Population SD would incorrectly be sqrt(8/3).
  assert.equal(trace.maxIntensity, 5);
  assert.deepEqual(trace.memberPaths, spectra.map((spectrum) => spectrum.path));
  assert.equal(group.status, 'ok');
  assert.deepEqual(group.commonRange, [0, 2]);
  assert.match(group.message, /sample SD/);
});

test('blank assignments preserve independent traces and names do not infer membership', () => {
  const a = run('/same_01', [5, 3, 9], [2, 0, 0]);
  const b = run('/same_02', [1, 2, 3]);
  const { traces, groups } = aggregate([a, b], { '/same_01': '  ' }, 'tic');
  assert.deepEqual(groups, []);
  assert.equal(traces.length, 2);
  assert.deepEqual(traces[0], { label: a.name, x: [2, 0, 0], mz: [2, 0, 0],
    intensities: [5, 3, 9], maxIntensity: 9 });
  assert.equal(Object.hasOwn(traces[0], 'sd'), false);
  assert.equal(Object.hasOwn(traces[0], 'replicateCount'), false);
});

test('group names are trimmed, case sensitive and retain first appearance order', () => {
  const spectra = [run('/a', [1]), run('/b', [2]), run('/c', [3]), run('/d', [4])];
  const { traces, groups } = aggregate(spectra, { '/a': ' Alpha ', '/c': 'Alpha', '/d': 'alpha' }, 'tic');
  assert.deepEqual(traces.map((trace) => trace.label), ['Alpha (n=2)', '/b.D', 'alpha (n=1)']);
  assert.deepEqual(groups.map((group) => group.groupName), ['Alpha', 'alpha']);
  assert.equal(traces[2].sd, null);
  assert.equal(groups[1].status, 'singleton');
  assert.match(groups[1].message, /SD is unavailable/);
});

test('interpolates only on the common range and retains every profile vertex', () => {
  const spectra = [run('/a', [0, 20, 40], [0, 2, 4]), run('/b', [2, 6, 10], [1, 3, 5])];
  const { traces: [trace] } = aggregate(spectra, { '/a': 'G', '/b': 'G' }, 'uv');
  assert.deepEqual(trace.x, [1, 2, 3, 4]);
  assert.deepEqual(trace.intensities, [6, 12, 18, 24]);
  close(trace.sd, [8, 16, 24, 32].map((value) => value / Math.sqrt(2)));
  assert.deepEqual(trace.commonRange, [1, 4]);
  assert.match(trace.alignment, /no extrapolation/);
  assert.equal(trace.derived, true);
});

test('duplicate times are averaged within each chromatogram before replicate statistics', () => {
  const spectra = [run('/a', [8, 2, 4, 4], [2, 0, 1, 0]), run('/b', [4, 6, 10])];
  const { traces: [trace] } = aggregate(spectra, { '/a': 'G', '/b': 'G' }, 'eic');
  assert.deepEqual(trace.x, [0, 1, 2]);
  assert.deepEqual(trace.intensities, [3.5, 5, 9]);
  close(trace.sd, [1, 2, 2].map((value) => value / Math.sqrt(2)));
  assert.equal(trace.replicateCount, 2);
});

test('duplicate centroid masses are summed within each spectrum', () => {
  const spectra = [run('/a', [8, 2, 4, 4], [102, 100, 101, 100]),
    run('/b', [4, 6, 10], [100, 101, 102])];
  const { traces: [trace] } = aggregate(spectra, { '/a': 'G', '/b': 'G' });
  assert.deepEqual(trace.x, [100, 101, 102]);
  assert.deepEqual(trace.intensities, [5, 5, 9]);
  close(trace.sd, [Math.sqrt(2), Math.sqrt(2), Math.sqrt(2)]);
});

test('omits error runs and invalid pairs without converting missing observations into zero', () => {
  const spectra = [run('/a', [2, 99, 4, 99, 99, 99], [0, NaN, 2, Infinity, null, '1']),
    run('/b', [4, 6, 8]), run('/bad', [100, 100, 100], [0, 1, 2], { status: 'error' })];
  const { traces: [trace], groups: [group] } = aggregate(spectra,
    { '/a': 'G', '/b': 'G', '/bad': 'G' }, 'tic');
  assert.equal(trace.label, 'G (n=2/3)');
  assert.deepEqual(trace.x, [0, 1, 2]);
  assert.deepEqual(trace.intensities, [3, 4.5, 6]);
  close(trace.sd, [2, 3, 4].map((value) => value / Math.sqrt(2)));
  assert.equal(group.usableCount, 2);
  assert.equal(group.requestedCount, 3);
  assert.equal(group.status, 'partial');
  assert.deepEqual(group.usableMemberPaths, ['/a', '/b']);
});

test('reports failed, singleton and disjoint groups without preventing other groups', () => {
  const spectra = [run('/bad', [], []), run('/single', [-4, -2], [0, 1]),
    run('/left', [2, 4], [0, 1]), run('/right', [4, 8], [2, 3]),
    run('/ok1', [2, 4], [0, 1]), run('/ok2', [4, 6], [0, 1])];
  const assignments = { '/bad': 'Bad', '/single': 'Solo', '/left': 'Disjoint',
    '/right': 'Disjoint', '/ok1': 'OK', '/ok2': 'OK' };
  const { traces, groups } = aggregate(spectra, assignments, 'uv');
  assert.deepEqual(groups.map((group) => group.status), ['empty', 'singleton', 'disjoint', 'ok']);
  assert.deepEqual(traces.map((trace) => trace.groupName), ['Solo', 'OK']);
  assert.deepEqual(traces[0].intensities, [-4, -2]);
  assert.equal(traces[0].maxIntensity, 0);
  assert.equal(traces[0].sd, null);
  for (const index of [0, 2]) assert.match(groups[index].message, /not plotted/);
});

test('negative means and their uncertainty remain signed, identical runs have zero SD', () => {
  const negative = aggregate([run('/a', [-6, -2]), run('/b', [-2, 2])],
    { '/a': 'N', '/b': 'N' }, 'uv').traces[0];
  assert.deepEqual(negative.intensities, [-4, 0]);
  close(negative.sd, [Math.sqrt(8), Math.sqrt(8)]);
  assert.ok(negative.intensities[1] - negative.sd[1] < 0);
  const identical = aggregate([run('/a', [2, 8, 4]), run('/b', [2, 8, 4])],
    { '/a': 'I', '/b': 'I' }, 'tic').traces[0];
  assert.deepEqual(identical.sd, [0, 0, 0]);
});

test('retains precise coordinate identity and stable variance at a large baseline', () => {
  const x = [100.00000000001, 100.00000000002];
  const baseline = 1e12;
  const spectra = [run('/a', [baseline + 1, baseline + 2], x),
    run('/b', [baseline + 3, baseline + 4], x), run('/c', [baseline + 5, baseline + 6], x)];
  const { traces: [trace] } = aggregate(spectra, { '/a': 'G', '/b': 'G', '/c': 'G' });
  assert.deepEqual(trace.x, x);
  assert.deepEqual(trace.intensities, [baseline + 3, baseline + 4]);
  assert.deepEqual(trace.sd, [2, 2]);
});

test('handles a shared single coordinate and does not mutate or alias input arrays', () => {
  const spectra = [run('/a', [4, 2, 6], [2, 1, 2]), run('/b', [8, 10], [2, 3])];
  const assignments = { '/a': 'G', '/b': 'G' };
  const before = structuredClone(spectra);
  const assignedBefore = structuredClone(assignments);
  for (const spectrum of spectra) {
    Object.freeze(spectrum.times);
    Object.freeze(spectrum.intensities);
    Object.freeze(spectrum);
  }
  Object.freeze(spectra);
  Object.freeze(assignments);
  const { traces: [trace] } = aggregate(spectra, assignments, 'tic');
  assert.deepEqual(trace.x, [2]);
  assert.deepEqual(trace.intensities, [6.5]);
  close(trace.sd, [3 / Math.sqrt(2)]);
  trace.x.push(9);
  trace.intensities.push(9);
  trace.memberPaths.push('/new');
  assert.deepEqual(spectra, before);
  assert.deepEqual(assignments, assignedBefore);
});

test('accepts empty or malformed collections and avoids inherited assignment names', () => {
  assert.deepEqual(aggregate(null, null), { traces: [], groups: [] });
  const assignments = Object.create({ '/a': 'Inherited' });
  const { traces, groups } = aggregate([null, false, run('/a', [2, 4]),
    run('/bad', [null, Infinity], [0, 1])], assignments, 'tic');
  assert.deepEqual(groups, []);
  assert.equal(traces.length, 1);
  assert.deepEqual(traces[0].intensities, [2, 4]);
});
