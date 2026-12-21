import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ResultSchema } from '@modelcontextprotocol/sdk/types.js';

async function setup(t) {
  await mkdir('.tmp', {recursive:true});
  const dir = await mkdtemp(resolve('.tmp/server-test-'));
  const file = resolve(dir,'config.json'); const events = resolve(dir,'events.jsonl');
  await writeFile(events,'');
  await writeFile(file,JSON.stringify({events,version:'1',tool:'fixture_tool',idleMs:60000}));
  const clients=[];
  t.after(async()=>{for(const client of clients) await client.close();await rm(dir,{recursive:true,force:true});});
  const env = {...process.env,PW_FIXTURE_CONFIG:file,PW_PROXY_CONFIG_DIR:resolve(dir,'settings')};
  return {file,dir,env,events:async()=> (await readFile(events,'utf8')).split('\n').filter(Boolean).map(JSON.parse),
    open:async()=>{const client=new Client({name:'server-test',version:'1'});clients.push(client);await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('test/server-fixture.js')],env,stderr:'inherit'}));return client;}};
}
async function call(client,name,args={}) {
  const result=await client.callTool({name,arguments:args});
  assert.ok(!result.isError,JSON.stringify(result));return JSON.parse(result.content[0].text);
}

test('SDK initialization, ping, instance listing and defaults stay local without an upstream',async t=>{
  const s=await setup(t);const client=await s.open();
  await client.ping();assert.deepEqual(await call(client,'browser_instance_list'),[]);
  assert.equal((await call(client,'setup_default_browser')).launch.defaultBrowser,'msedge');
  for(const method of ['prompts/list','resources/list','resources/templates/list']) await assert.rejects(client.request({method},ResultSchema),{code:-32601});
  assert.deepEqual(await s.events(),[]);
});

test('fresh discovery preserves the full extended catalog and changed upstream fields',async t=>{
  const s=await setup(t); const fields={ttlMs:0,cacheScope:'session',resultType:'catalog',_meta:{sessionId:'fixture-session'},futureField:{unknown:true}};
  const config=JSON.parse(await readFile(s.file,'utf8'));
  await writeFile(s.file,JSON.stringify({...config,resultFields:fields,extraAnnotations:{vendorHint:'keep'},extraToolFields:{vendorExtension:{keep:true}}}));
  const client=await s.open(); const first=await client.request({method:'tools/list'},ResultSchema);
  for(const [key,value] of Object.entries(fields)) assert.deepEqual(first[key],value);
  assert.deepEqual(first.tools.slice(0,4).map(x=>x.name),['browser_instance_start','browser_instance_list','browser_instance_stop','setup_default_browser']);
  assert.ok(first.tools[4].inputSchema.required.includes('instanceId'));
  assert.equal(first.tools[4].annotations.vendorHint,'keep');assert.deepEqual(first.tools[4].vendorExtension,{keep:true});
  await writeFile(s.file,JSON.stringify({...config,tool:'updated_tool'}));
  assert.equal((await client.listTools()).tools[4].name,'updated_tool');
  assert.equal((await s.events()).filter(x=>x.event==='start').length,2);
});

test('defaults survive server restarts and reset per mode without upstream calls',async t=>{
  const s=await setup(t);const first=await s.open();const empty=await call(first,'setup_default_browser');
  const path=resolve('.tmp/fixture-browser');
  assert.equal((await call(first,'setup_default_browser',{mode:'extension',executablePath:path})).extension.executablePath,path);
  await first.close();const second=await s.open();
  assert.equal((await call(second,'setup_default_browser')).extension.executablePath,path);
  assert.deepEqual(await call(second,'setup_default_browser',{mode:'extension',executablePath:null}),empty);
  const bad=await second.callTool({name:'setup_default_browser',arguments:{mode:'launch'}});assert.equal(bad.isError,true);
  assert.deepEqual(await s.events(),[]);
});

test('server routes instances, strips routing IDs, stops explicitly and never retries failed operations',async t=>{
  const s=await setup(t);const client=await s.open();
  const first=await call(client,'browser_instance_start'); const second=await call(client,'browser_instance_start',{mode:'extension'});
  assert.notEqual(first.instanceId,second.instanceId);
  await call(client,'fixture_tool',{instanceId:second.instanceId});
  const bad=await client.callTool({name:'fail',arguments:{instanceId:first.instanceId}});assert.equal(bad.isError,true);
  const calls=(await s.events()).filter(x=>x.event==='call');assert.equal(calls.length,3);assert.ok(calls.every(x=>!x.hasInstanceId));
  await call(client,'browser_instance_stop',{instanceId:first.instanceId});
  const stale=await client.callTool({name:'fixture_tool',arguments:{instanceId:first.instanceId}});assert.equal(stale.isError,true);
  await call(client,'fixture_tool',{instanceId:second.instanceId});
});

test('client cancellation leaves a running operation in its instance queue without replay',async t=>{
  const s=await setup(t);const client=await s.open();const {instanceId}=await call(client,'browser_instance_start');
  const controller=new AbortController();
  const active=client.callTool({name:'fixture_tool',arguments:{instanceId,delay:150}},undefined,{signal:controller.signal});
  const rejected=assert.rejects(active);await sleep(30);controller.abort();await rejected;
  await call(client,'fixture_tool',{instanceId});
  const events=await s.events();
  assert.deepEqual(events.filter(x=>['call','finished'].includes(x.event)).map(x=>x.event),['call','finished','call','finished']);
});

test('SDK extension start connects through tabs with the saved profile and returns connection errors immediately',async t=>{
  const s=await setup(t);const client=await s.open();
  const path=resolve('.tmp/portable-browser');
  await call(client,'setup_default_browser',{mode:'extension',executablePath:path,profileDirName:'Profile 6'});
  const saved=await call(client,'setup_default_browser');assert.equal(saved.extension.profileDirName,'Profile 6');
  const started=await call(client,'browser_instance_start',{mode:'extension'});
  assert.equal(started.state,'open');assert.ok(started.tabs.content.length);
  const details=JSON.parse(started.tabs.content[0].text);
  assert.equal(details.browserArgs[details.browserArgs.indexOf('--executable-path')+1],path);
  assert.equal(details.browserArgs[details.browserArgs.indexOf('--profile-dir-name')+1],'Profile 6');
  const config=JSON.parse(await readFile(s.file,'utf8'));await writeFile(s.file,JSON.stringify({...config,failTabs:true}));
  const failed=await client.callTool({name:'browser_instance_start',arguments:{mode:'extension'}});
  assert.equal(failed.isError,true);assert.match(failed.content[0].text,/Fixture connection failure/);
  const instances=await call(client,'browser_instance_list');assert.equal(instances.filter(x=>x.state==='open').length,1);
  assert.equal((await s.events()).filter(x=>x.event==='call').length,2);
});
