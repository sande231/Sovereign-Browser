const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const state = require('../src/text-model-state');
const { MODEL_ID } = require('../src/text-model-manifest');
const base = { id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC' };
const larger = { id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC' };
const candidate = { id: MODEL_ID, optionalVerified: true };
for (const [a, b, expected] of [[null,base,false],[base,null,false],[base,{},false],[{},candidate,false],[base,base,false],[base,larger,false],[base,candidate,true],[candidate,base,true]]) {
  assert.equal(state.candidateTransition(a,b), expected);
}
// Exercise the actual new listener with the startup event ordering, before ai.getState resolves.
const source = fs.readFileSync(require.resolve('../src/sidebar.js'),'utf8');
const start = source.indexOf('window.sovereign.modelSetup.onState(state => {');
const end = source.indexOf('\n});',start)+4;
let listener, unloads=0, renders=0;
vm.runInNewContext(`let sidebarState=null, engineLoaded=false, modelCached=false;\n${source.slice(start,end)}`, {
  window: { SovereignTextModelState: state, sovereign: { modelSetup: { onState: fn => listener=fn } } },
  getEngineApi: () => ({ unload: async () => { unloads++; } }), render: () => { renders++; }, renderModelInfo() {}, modelProgress: {}
});
listener({model:base}); listener({model:base});
assert.equal(unloads,0,'base startup must not unload');
assert.equal(renders,0,'setup snapshot must not replace full base sidebar state');
const cases = [
  [{status:'idle'},'download'], [{status:'downloading'},'cancel'], [{status:'ready',cached:true},'loadAction'], [{loaded:true},'loaded'],
  ...['paused','stalled','incomplete','bad-response','disk-low','offline-pause'].map(errorCode => [{errorCode},'resume']),
  ...['hash','hash-mismatch','sums','http','redirect','disk'].map(errorCode => [{errorCode},'retry']),
  [{errorCode:'corrupt'},'repair']
];
for (const [input, expected] of cases) assert.equal(state.mainAction(input),expected,JSON.stringify(input));
const { TEXT } = require('../src/text-model-strings');
assert.equal(TEXT.loadAction,'Load model'); assert.equal(TEXT.removeAction,'Delete model files');
assert.equal(TEXT.resume,'Resume'); assert.equal(TEXT.retry,'Retry'); assert.equal(TEXT.repair,'Repair');
console.log('text model transition/startup isolation and button state tests passed');

// Run each actual renderer against the same state matrix, including Loaded.
function functionSource(file, name) {
  const input=fs.readFileSync(require.resolve('../src/'+file),'utf8');
  const start=input.indexOf('function '+name+'(');
  return input.slice(start,input.indexOf('\n}',start)+2);
}
const model={...candidate, labels:TEXT};
for (const [input,expected] of cases) {
  const setup={...input,model};
  const ask={settings:{},setupState:setup,modelCached:false,engineLoaded:Boolean(input.loaded),
    modelSetupCard:{},modelStatus:{},downloadModelButton:{},window:{SovereignTextModelState:state}};
  vm.runInNewContext(functionSource('ask.js','renderModelSetupState')+';renderModelSetupState(setupState);',ask);
  assert.equal(ask.downloadModelButton.textContent,TEXT[expected],'Ask '+expected);
  const sidebar={sidebarState:{model},candidateSetupState:setup,modelCached:false,engineLoaded:Boolean(input.loaded),
    modelName:{},modelSize:{},downloadModelButton:{},window:{SovereignTextModelState:state}};
  vm.runInNewContext(functionSource('sidebar.js','renderModelInfo')+';renderModelInfo();',sidebar);
  assert.equal(sidebar.downloadModelButton.textContent,TEXT[expected],'sidebar '+expected);
  const settings={setup,autoModel:{},startModelButton:{},cancelModelButton:{},saveChats:{},modelStatus:{},
    setupText:()=>'',document:{getElementById:()=>({})},window:{SovereignTextModelState:state}};
  vm.runInNewContext(functionSource('settings.js','renderAiSettings')+';renderAiSettings({},setup);',settings);
  assert.equal(settings.startModelButton.textContent,TEXT[expected],'Settings '+expected);
}
console.log('Ask, sidebar and Settings button labels match every recovery state');
