import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
let api;
globalThis.window = { __ModuleLoader__: { load: mod => { api = mod.factory(() => ({})).__internals; } } };
await import('../lib/client.js?balance-tests');
delete globalThis.window;
const usd = balance => ({ currency: 'USD', balance });
const response = (value, bonusWallets = []) => ({ ok: true, value: { status: 'ready', value, bonusWallets } });
test('actual wallet currencies, exact cents, and positive bonus amounts remain separate', () => {
  const {rows} = api.parseDeepSeekBalance(response([{currency: 'CNY', balance:'9007199254740993.129'},usd('-1.235'),usd('0e-12')],[usd('1e-7'),usd('0.00')]));
  assert.deepEqual(rows[0].wallets.map(w => [w.kind,w.amount]), [['充值余额','¥9,007,199,254,740,993.12'],['充值余额','-$1.24'],['充值余额','$0.00'],['赠送余额','<$0.01']]);
  assert.deepEqual(rows[0].windows, []);
});
test('no-data, signed-out, failure and unknown currency never become zero', () => {
  for(const result of [response([]), {ok:true,value:null}, {ok:true,value:{status:'failed'}}, {ok:false}, response([{currency:'EUR',balance:'0'}])]) {
    const {rows,message} = api.parseDeepSeekBalance(result);
    assert.deepEqual(rows,[]); assert.ok(message);
  }
});
test('sign-out invalidates an in-flight wallet read and does not affect other providers', async () => {
  let signedIn = true, finishRead, reads = 0;
  const events = new Map();
  const ctl = api.createController({get: () => null});
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ok:true,json:async()=>({pool:{accounts:[]}}),headers:{get:()=>null}});
  try {
    ctl.bindAccount({ on:(k,f)=>events.set(k,f),effect:()=>{},accountUi:{getSnapshot:()=>({view:{status:signedIn?'credential-stored':'signed-out'}}),clientMetadata:()=>({})},locale:{getSnapshot:()=>({active:'zh'})},remote:{account:{getBalance:()=>{reads++;return new Promise(r=>{finishRead=r})}}} });
    const done = ctl.refresh(); await tick(); assert.equal(reads,1);
    signedIn=false; events.get('account-ui/change')({},true);
    finishRead(response([usd('99.5')])); await done;
    assert.equal(reads,1); assert.deepEqual(ctl.getSnapshot().deepseek,{rows:[],message:'未登录'});
    assert.equal(ctl.getSnapshot().agy.message,'暂无账户');
  } finally {globalThis.fetch=prevFetch;}
});
