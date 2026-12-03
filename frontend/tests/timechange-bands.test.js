const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const chartSource = fs.readFileSync(path.join(__dirname, '../js/charts.js'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function chartHarness() {
  const container = { dataset: {} };
  const plots = [];
  const relayouts = [];
  const context = vm.createContext({
    document: { getElementById: id => id === 'test-plot' ? container : null },
    Plotly: {
      newPlot(id, traces, layout) {
        const plot = { _fullLayout: { yaxis: { range: [-5, 15] } } };
        plots.push({ id, traces, layout });
        return Promise.resolve(plot);
      },
      relayout(plot, layout) {
        relayouts.push(layout);
        return Promise.resolve(plot);
      },
    },
  });
  vm.runInContext(chartSource, context);
  const render = vm.runInContext('(spectra, options) => charts.plotMassSpectraOverlay("test-plot", spectra, options)', context);
  return { render, plots, relayouts };
}

test('mean ± SD uses an unhoverable matching translucent polygon and keeps negative lower bounds', async () => {
  const { render, plots } = chartHarness();
  const input = [{ mz: [0, 1, 2], intensities: [2, 4, 1], sd: [3, 1, 0.5], label: 'HER2', color: '#123456', width: 2, replicateCount: 3 }];
  const original = plain(input);
  await render(input, { normalize: false });
  const [band, mean] = plain(plots[0].traces);
  assert.deepEqual(band.x, [0, 1, 2, 2, 1, 0]);
  assert.deepEqual(band.y, [-1, 3, 0.5, 1.5, 5, 5]);
  assert.equal(band.fill, 'toself');
  assert.equal(band.fillcolor, mean.line.color);
  assert.equal(band.fillcolor, '#123456');
  assert.equal(band.opacity, 0.18);
  assert.equal(band.line.width, 0);
  assert.equal(band.hoverinfo, 'skip');
  assert.equal(band.showlegend, false);
  assert.equal(mean.showlegend, true);
  assert.equal(band.legendgroup, mean.legendgroup);
  assert.equal(mean.line.width, 2);
  assert.deepEqual(mean.y, [2, 4, 1]);
  assert.deepEqual(mean.customdata, [[3, 3], [1, 3], [0.5, 3]]);
  assert.match(mean.hovertemplate, /n=%\{customdata\[1\]\}/);
  assert.deepEqual(input, original, 'rendering must leave original measurements unchanged');
});

test('all mean lines draw above all SD bands and retain their own color and one legend entry', async () => {
  const { render, plots } = chartHarness();
  await render([
    { mz: [0, 1], intensities: [1, 2], sd: [0.1, 0.2], label: 'A', replicateCount: 2 },
    { mz: [0, 1], intensities: [2, 1], sd: [0.2, 0.1], label: 'B', replicateCount: 4 },
    { mz: [0, 1], intensities: [0, 1], label: 'Guide', showLegend: false, hoverInfo: 'skip', dash: 'dash' },
  ], {});
  const traces = plain(plots[0].traces);
  assert.equal(traces.length, 5);
  assert.deepEqual(traces.slice(0, 2).map(trace => trace.fill), ['toself', 'toself']);
  assert.deepEqual(traces.slice(2).map(trace => trace.name), ['A', 'B', 'Guide']);
  assert.equal(traces[0].fillcolor, traces[2].line.color);
  assert.equal(traces[1].fillcolor, traces[3].line.color);
  assert.notEqual(traces[0].fillcolor, traces[1].fillcolor);
  assert.notEqual(traces[0].legendgroup, traces[1].legendgroup);
  assert.equal(traces.filter(trace => trace.showlegend).length, 2);
  assert.equal(traces[4].hoverinfo, 'skip');
  assert.equal(traces[4].line.dash, 'dash');
  assert.equal(traces[4].customdata, undefined);
});

test('normalization applies the mean normalization magnitude to SD without changing the source', async () => {
  const { render, plots } = chartHarness();
  const input = [{ mz: [0, 1], intensities: [10, 20], sd: [2, 4], replicateCount: 3 }];
  const original = plain(input);
  await render(input, { normalize: true });
  const [band, mean] = plain(plots[0].traces);
  assert.deepEqual(mean.y, [0.5, 1]);
  assert.deepEqual(mean.customdata, [[0.1, 3], [0.2, 3]]);
  assert.deepEqual(band.y, [0.4, 0.8, 1.2, 0.6]);
  assert.deepEqual(input, original);
});

test('zero and negative maxima preserve legacy mean normalization with nonnegative SD magnitude', async () => {
  const { render, plots } = chartHarness();
  await render([{ mz: [0, 1], intensities: [-2, 0], sd: [1, 0.5] }], { normalize: true });
  assert.deepEqual(plain(plots[0].traces[1].y), [-2, 0]);
  assert.deepEqual(plain(plots[0].traces[0].y), [-3, -0.5, 0.5, -1]);
  await render([{ mz: [0, 1], intensities: [-4, -2], sd: [1, 0.5] }], { normalize: true });
  assert.deepEqual(plain(plots[1].traces[1].y), [2, 1]);
  assert.deepEqual(plain(plots[1].traces[0].y), [1.5, 0.75, 1.25, 2.5]);
});

test('legacy spectra and invalid SD arrays remain single unchanged mean traces', async () => {
  const { render, plots } = chartHarness();
  const spectrum = { mz: [100, 200], intensities: [10, 20], label: 'Original', color: '#abcdef', width: 3, dash: 'dot', hoverInfo: 'skip', showLegend: false };
  for (const sd of [undefined, null, [], [1], [1, -1], [1, NaN]]) {
    await render([{ ...spectrum, sd }], {});
    const traces = plain(plots.at(-1).traces);
    assert.deepEqual(traces, [{
      x: [100, 200], y: [10, 20], type: 'scatter', mode: 'lines', name: 'Original',
      line: { color: '#abcdef', width: 3, dash: 'dot' }, showlegend: false, hoverinfo: 'skip',
    }]);
  }
  await render([spectrum], { normalize: true });
  assert.deepEqual(plain(plots.at(-1).traces[0].y), [0.5, 1]);
});

test('unknown replicate counts are omitted from the mean hover label', async () => {
  const { render, plots } = chartHarness();
  await render([{ mz: [0, 1], intensities: [1, 2], sd: [0.1, 0.2] }], {});
  assert.doesNotMatch(plots[0].traces[1].hovertemplate, /n=/);
});

test('manual axis bounds still apply with bands, including a one-sided bound', async () => {
  const { render, plots, relayouts } = chartHarness();
  const input = [{ mz: [0, 1], intensities: [1, 2], sd: [0.1, 0.2] }];
  await render(input, { yMin: -2, yMax: 10 });
  assert.deepEqual(plain(plots[0].layout.yaxis.range), [-2, 10]);
  assert.equal(plots[0].layout.yaxis.autorange, false);
  await render(input, { yMax: 8 });
  assert.deepEqual(plain(relayouts[0]), { 'yaxis.range': [-5, 8], 'yaxis.autorange': false });
});
