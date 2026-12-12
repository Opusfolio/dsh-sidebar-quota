import test from 'node:test';
import assert from 'node:assert/strict';
import { createUsageReport, summarize } from '../lib/usage.js';
import { apply } from '../lib/index.js';

const u = n => ({ inputTokens: n, outputTokens: 5, cacheReadTokens: 20, cacheWriteTokens: 1, totalTokens: n+26 });
const context = (provider, model) => ({ type:'request/context', data:{provider,model} });
const message = (step, usage, source) => ({ type:'assistant/message', data:{turn:1,step,usage,message:{source,content:'private text'}},time:step*100 });
const attempt = (...values) => ({ type:'assistant/attempt', data:{turn:1,step:1,stream:values.map(n=>({type:'chunk',chunk:{type:'usage',usage:u(n)}}))},time:99 });
const signal = new AbortController().signal;

test('last reported sample, replacement and separate retries, including cache just once', () => {
  const events=[context('p','one'),attempt(2,3),{type:'llm/retry-started',data:{turn:1,step:1}},attempt(50),message(1,u(4)),message(2,u(5),{provider:'q',model:'two'}),message(3)];
  const result=summarize(events);
  assert.deepEqual(result.rows.map(r=>[r.provider,r.model,r.total,r.calls]),[['p','one',59,2],['q','two',31,1]]);
  assert.equal(result.missing,1); assert.equal(result.first,99); assert.equal(result.last,200);
  assert.equal(summarize([message(1,{inputTokens:1,outputTokens:3})]).rows[0].total,4);
});

function fixture(){
  const db=new Map(); let opens=0, closes=0;
  const storage={
    async list(){ return Array.from(db,([id, v])=>({header:{id},revision:v.rev})); },
    async open(id,access){assert.equal(access,'read'); opens++;const v=db.get(id);return {
      inheritedEventCount:v.cut??0, async read(start){return {events:v.events.slice(start)}}, async close(){closes++;}
    }}
  };
  return {db,storage,stats:()=>[opens,closes]};
}

test('skip inherited requests, merge by source and model, cache revisions and remove deleted sessions',async()=>{
  const {db,storage,stats}=fixture();const run=createUsageReport(storage);
  const parent=[context('openai-codex','a'),message(1,u(1))];
  db.set('s1',{rev:'0',events:parent});
  db.set('s2',{rev:'1',cut:2,events:[...parent,context('openai-codex','b'),message(2,u(2)),context('openai-codex','a'),message(3,u(3)),context('other','b'),message(4,u(4))]});
  const r=await run(signal); assert.equal(r.total,114);assert.equal(r.groups[0].total,84);assert.equal(r.groups[0].models[0].total,56);assert.equal(r.groups.length,2);
  assert.equal(JSON.stringify(r).includes('private text'),false);assert.equal(JSON.stringify(r).includes('s1'),false);
  await run(signal);assert.deepEqual(stats(),[2,2]);db.delete('s2');db.set('s1',{rev:'2',events:[...parent,message(2,u(4))]});
  assert.equal((await run(signal)).total,57);assert.deepEqual(stats(),[3,3]);
});

test('host midnights split daily totals after retry replacement and inherited-prefix removal', async () => {
  const {db, storage} = fixture();
  const midnight = new Date(2026, 0, 1).getTime();
  const before = {...message(1,u(10)), time:midnight-1};
  const after = {...message(2,u(11)), time:midnight};
  const missing = {...message(3), time:midnight+1};
  db.set('root', {rev:1,events:[context('p','a'),before,after,missing]});
  db.set('fork', {rev:1,cut:2,events:[context('p','a'),before,context('p','b'),after]});
  const report = await createUsageReport(storage)(signal);
  assert.deepEqual(report.daily.map(day=>[day.date,day.calls,day.total,day.missing]),
    [['2025-12-31',1,36,0],['2026-01-01',2,74,1]]);
  assert.equal(report.daily[1].groups[0].models.length,2);
  for (const key of ['total','read','write','input','output','calls','missing']) {
    assert.equal(report.daily.reduce((n,day)=>n+day[key],0), report[key]);
  }
  assert.equal(report.undated,0);
});

test('report unavailable and partial data, release handles even when reads fail',async()=>{
  const {db,storage,stats}=fixture();const run=createUsageReport(storage);
  assert.equal((await run(signal)).calls,0);db.set('bad',{rev:'x'});assert.equal((await run(signal)).status,'unavailable');
  db.set('good',{rev:'y',events:[message(1,u(7))]});assert.equal((await run(signal)).skipped,1);assert.deepEqual(stats(),[3,3]);
  await assert.rejects(run(AbortSignal.abort()));
});

test('two independent RPC routes, reject arbitrary payloads, coalesce and dispose',async()=>{
  const {db,storage,stats}=fixture();db.set('s',{rev:'1',events:[message(1,u(9))]});
  const routes=new Map(),cleanup=[];
  const ctx={inject:(_,run)=>run(ctx),sessionPersistence:storage,effect:fn=>cleanup.push(fn()),connection:{fetch:{register:r=>routes.set(r.path,r)}}};apply(ctx);
  assert(routes.has('/api/dsh-sidebar-quota/qwen-token-plan'));
  const method='dsh-sidebar-quota/token-usage',path='/api/'+method;
  const call=(payload={})=>routes.get(path).fetch(new Request('http://localhost'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'client-request',method,payload,rpcId:crypto.randomUUID()})}));
  assert.equal((await call({id:'s'})).status,400);const responses=await Promise.all([call(),call()]);
  for(const response of responses)assert.equal((await response.json()).result.value.total,35);
  assert.deepEqual(stats(),[1,1]);cleanup.forEach(fn=>fn());assert.equal((await call()).status,503);
});
