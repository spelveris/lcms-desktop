const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const shared = '/Volumes/lab/Group/LC-MS Agilent data';
const personal = { name: 'JHu', path: `${shared}/JHu` };
const dated = `${personal.path}/20261026`;
const volumeData = { volumes: [
  { name: 'lab', path: '/Volumes/lab' },
  { name: 'LC-MS Agilent data', path: shared, pinned: true },
], personal_folder: personal };

function fixture() {
  const nodes = new Map();
  class Element {
    constructor() {
      this.children = [];
      this.listeners = {};
      this.attributes = {};
      this.classList = { add: name => { this.className += ` ${name}`; } };
    }
    set innerHTML(_) { this.children = []; }
    appendChild(child) { this.children.push(child); }
    addEventListener(event, callback) { this.listeners[event] = callback; }
    setAttribute(name, value) { this.attributes[name] = value; }
  }
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, new Element());
    return nodes.get(id);
  };
  const browsed = [];
  const api = { getVolumes: async () => volumeData };
  const context = vm.createContext({ api, browsed,
    localStorage: { getItem: key => key === 'lcms-custom-mounts' ? JSON.stringify([dated, personal.path]) : null },
    document: { getElementById: element, createElement: () => new Element(), addEventListener() {} },
  });
  const run = code => vm.runInContext(code, context);
  run(fs.readFileSync(path.join(__dirname, '../js/app.js'), 'utf8'));
  run('browseTo = path => browsed.push(path)');
  return { api, browsed, element, run };
}

test('the File Browser pins only the shared and personal folders and shows saved paths under Volumes', async () => {
  const { browsed, element, run } = fixture();
  run('initFileBrowser()');
  await run('loadVolumes()');
  const shortcuts = element('mount-buttons');
  const extras = element('volume-shortcuts');
  assert.deepEqual(shortcuts.children.map(button => button.textContent), ['LC-MS Agilent data', 'JHu']);
  assert.match(shortcuts.children[0].className, /mount-btn-pinned/);
  assert.match(shortcuts.children[1].className, /mount-btn-personal/);
  assert.equal(extras.hidden, true);
  shortcuts.children[1].listeners.click();
  assert.deepEqual(browsed, [personal.path]);

  const volumes = element('btn-volumes');
  volumes.listeners.click();
  assert.equal(volumes.attributes['aria-expanded'], 'true');
  assert.equal(extras.hidden, false);
  assert.deepEqual(extras.children.map(button => button.textContent), ['lab', '20261026']);
  volumes.listeners.click();
  assert.equal(volumes.attributes['aria-expanded'], 'false');
  assert.equal(extras.hidden, true);
});

test('a fresh unmatched account result removes the personal shortcut even if an older request resolves later', async () => {
  const { api, element, run } = fixture();
  await run('loadVolumes()');
  let resolveOldRequest;
  api.getVolumes = () => new Promise(resolve => { resolveOldRequest = resolve; });
  const oldRequest = run('loadVolumes()');
  api.getVolumes = async () => ({ ...volumeData, personal_folder: null });
  await run('loadVolumes()');
  resolveOldRequest(volumeData);
  await oldRequest;
  assert.deepEqual(element('mount-buttons').children.map(button => button.textContent), ['LC-MS Agilent data']);
});

test('folder date sorting uses creation rather than copied or recently modified timestamps in both directions', () => {
  const {run} = fixture();
  const items = [
    {name:'old-folder',is_dir:true,created:100,modified:900},
    {name:'new-folder',is_dir:true,created:300,modified:200},
    {name:'middle-folder',is_dir:true,created:200,modified:700},
  ];
  const sorted = mode => Array.from(run(`sortItems(${JSON.stringify(items)},'${mode}').map(item=>item.name)`));
  assert.deepEqual(sorted('date-desc'), ['new-folder','middle-folder','old-folder']);
  assert.deepEqual(sorted('date-asc'), ['old-folder','middle-folder','new-folder']);
  assert.deepEqual(sorted('name-asc'), ['middle-folder','new-folder','old-folder']);
  assert.deepEqual(sorted('name-desc'), ['old-folder','new-folder','middle-folder']);
});

test('missing folder birthtime falls back to modified while sample and file dates keep their existing meaning', () => {
  const {run} = fixture();
  const items = [
    {name:'folder',is_dir:true,created:null,modified:300},
    {name:'file.txt',is_dir:false,created:900,modified:200},
    {name:'sample.D',is_dir:true,is_d_folder:true,created:1000,modified:100},
    {name:'missing',is_dir:true,created:'not-a-date',modified:50},
    {name:'Wash.D',is_dir:true,is_d_folder:true,is_wash_position:true,created:2000,modified:5000},
  ];
  const sorted = mode => Array.from(run(`sortItems(${JSON.stringify(items)},'${mode}').map(item=>item.name)`));
  assert.deepEqual(sorted('date-desc'), ['folder','file.txt','sample.D','missing','Wash.D']);
  assert.deepEqual(sorted('date-asc'), ['missing','sample.D','file.txt','folder','Wash.D']);
});

test('dated folders retain calendar order despite reversed creation and copied modified timestamps', () => {
  const {run} = fixture();
  const items = [
    {name:'20251023',is_dir:true,created:1794888251,modified:1794888251},
    {name:'20260113',is_dir:true,created:1768319007,modified:1794888251},
  ];
  const sorted = mode => Array.from(run(`sortItems(${JSON.stringify(items)},'${mode}').map(item=>item.name)`));
  assert.deepEqual(sorted('date-desc'), ['20260113','20251023']);
  assert.deepEqual(sorted('date-asc'), ['20251023','20260113']);
});

test('folder date prefixes accept compact and separated dates with descriptions and validate the calendar', () => {
  const {run} = fixture();
  const names = ['20240101', '2024.02.29 HER2', '2024-03-01 control', '2024_04_01 repeats', '2024 05 01 files'];
  const items = names.map((name,index)=>({name,is_dir:true,created:500-index,modified:1000-index}));
  assert.deepEqual(Array.from(run(`sortItems(${JSON.stringify(items)},'date-desc').map(item=>item.name)`)), [...names].reverse());
  const invalid = [
    {name:'20260229 invalid leap day',is_dir:true,created:300,modified:1},
    {name:'20261301 invalid month',is_dir:true,created:200,modified:900},
    {name:'202601130 extra digit',is_dir:true,created:100,modified:800},
    {name:'undated',is_dir:true,created:50,modified:700},
  ];
  assert.deepEqual(Array.from(run(`sortItems(${JSON.stringify(invalid)},'date-desc').map(item=>item.name)`)), invalid.map(item=>item.name));
  const samples = [
    {name:'20260113.D',is_dir:true,is_d_folder:true,created:500,modified:1},
    {name:'20251023.D',is_dir:true,is_d_folder:true,created:1,modified:500},
  ];
  assert.deepEqual(Array.from(run(`sortItems(${JSON.stringify(samples)},'date-desc').map(item=>item.name)`)), ['20251023.D','20260113.D']);
});
