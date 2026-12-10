const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { makeTempDir } = require('./fixtures/temp-dirs');
const { fixture } = require('./fixtures/text-model');
const { createTextModelService } = require('../src/text-model-service');
const { isCanceled } = require('../src/text-model-state');
const { text, TEXT } = require('../src/text-model-strings');
const D = require('../src/text-model-download');
async function main() {
  const { manifest, payloads } = fixture();
  const rootDir = await fs.realpath(makeTempDir('sovereign-text-recovery-'));
  const dir = D.modelDir(rootDir, manifest), states = [];
  let reply;
  const service = createTextModelService({ manifest, rootDir, freeBytes: async () => 1e10,
    isOffline: () => false, receipt: () => () => {}, onState: state => states.push(state),
    fetchFile: async (url, options) => {
      options.beforeHop({url}); options.onHop({url,index:0});
      return reply ? reply() : new Response(payloads[url.split('/').pop()], {
        headers: {'content-length': String(payloads[url.split('/').pop()].length)}
      });
    }
  });
  try {
    await assert.rejects(service.prepare(1), {code:'missing',message:TEXT.absent});
    assert.equal(states.at(-1).status,'idle'); assert.equal(states.at(-1).action,'download');
    await service.start(); assert.equal(states.at(-1).status,'ready');
    const count = states.length;
    const preparing = service.prepare(1); service.revoke(1);
    await assert.rejects(preparing, isCanceled);
    assert.equal(states.length,count,'cancelled prepare must leave verified state untouched');
    assert.equal(states.at(-1).cached,true);
    // Revoke while verification is awaiting filesystem reads, not just before the queue runs.
    const inFlight = service.prepare(2);
    await new Promise(resolve => setImmediate(resolve)); service.revoke(2);
    await assert.rejects(inFlight,isCanceled);
    assert.equal(states.length,count);
    await fs.writeFile(path.join(dir,'params_shard_0.bin'),'bad weights!');
    assert.equal(await service.check(),false);
    assert.equal(states.at(-1).errorCode,'corrupt'); assert.equal(states.at(-1).action,'repair');
    const cases = [
      () => new Response(Buffer.alloc(12),{headers:{'content-length':'12','content-encoding':'gzip'}}),
      () => new Response(Buffer.alloc(8),{status:206,headers:{'content-length':'8','content-range':'bytes 0-7/12'}}),
      () => new Response(Buffer.alloc(12),{headers:{'content-length':'13'}}),
      () => new Response(Buffer.alloc(13),{headers:{'content-length':'12'}})
    ];
    for (let i=0;i<cases.length;i++) {
      await service.remove();
      if(i===1) { await fs.mkdir(dir,{recursive:true}); await fs.writeFile(path.join(dir,'params_shard_0.bin.part'),'tiny'); }
      reply=cases[i]; await service.start();
      assert.equal(states.at(-1).errorCode,'bad-response');
      assert.equal(states.at(-1).text,text('error',{reason:text('incomplete',{file:'params_shard_0.bin'})}));
      assert.equal(states.at(-1).action,'resume');
      if(i===1 || i===3) await assert.rejects(fs.stat(path.join(dir,'params_shard_0.bin.part')),{code:'ENOENT'});
      await service.check(); assert.equal(states.at(-1).action,'resume','cache probes preserve recovery state');
    }
    await service.remove(); reply=() => new Response(Buffer.alloc(12),{headers:{'content-length':'12'}});
    await service.start(); assert.equal(states.at(-1).action,'retry');
    await service.check(); assert.equal(states.at(-1).action,'retry');
  } finally { await fs.rm(rootDir,{recursive:true,force:true}); }
  console.log('text model recovery, bad responses and cancelled preflight tests passed');
}
main().catch(error => {console.error(error);process.exitCode=1;});
