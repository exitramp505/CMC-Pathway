'use strict';
// Local tests only. No network, real user profiles, payments or outbound email.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const checkoutHTML=readFileSync(join(__dirname,'../east-registration.html'),'utf8');
assert.doesNotMatch(checkoutHTML,/own lodging|own accommodations/i);
assert.match(checkoutHTML,/FRI[^]*?19[^]*?Open Bible Roundtable · 6 PM \(tentative\)/);
const checkoutUI=readFileSync(join(__dirname,'../east-guest.js'),'utf8');
assert.doesNotMatch(checkoutHTML,/<paypal-button|<paypal-basic-card-button/);
assert.doesNotMatch(checkoutUI,/paypal-payments|paypal-guest-payments|createPayPalOneTimePaymentSession/);
assert.match(checkoutHTML,/<apple-pay-button/);
assert.match(checkoutHTML,/<section id="overview"[^>]*hidden/);
assert.match(checkoutHTML,/<div id="start" hidden>/);
assert.match(checkoutUI,/if\(previous\?\.order\)showForm\(\);else showTrip\(\)/);
assert.doesNotMatch(checkoutHTML,/mastervacationhomes\.com/);
const config={ticket_code:'EAST-TEST',id:1,invite:'a'.repeat(48),active:true,closes_at:'2099-01-01'};
const rows=[],sent=[],credits=[];
function from(table){
  const data=table==='cmc_east_expo'?[config]:table==='cmc_east_coverage'?credits:rows;
  let filters=[],patch=null;
  const op={
    select(){return op;},eq(k,v){filters.push(x=>x[k]===v);return op;},
    insert(x){data.push({active:true,checkout:'manual',id:randomUUID(),stage:'Pending',created_at:new Date().toISOString(),revision:0,review:{},receipt:false,notice:false,...x});return op;},
    update(x){patch=x;return op;},
    result(){const r=data.filter(x=>filters.every(fn=>fn(x)));if(patch)r.forEach(x=>Object.assign(x,patch));return r;},
    single(){return {data:op.result().at(-1)};},maybeSingle(){return op.single();},
    order(){return {data:op.result()};},then(cb){cb({data:op.result()});}
  };return op;
}
const db={from};
const modulePath=require.resolve('../netlify/functions/_event-access.js');
require.cache[modulePath]={exports:{adminClient:()=>db,requireViewer:async event=>({
  user:{email:event.headers.authorization==='test'?'george@openbibleeast.org':'unrelated@example.org',email_confirmed_at:'2026'},
  viewer:{account_role:'cmc_admin'},supabase:db
})}};
require.cache[require.resolve('resend')]={exports:{Resend:class{constructor(){this.emails={send:async m=>{sent.push(m);return {data:{id:'test'}};}};}}}};
process.env.FROM_EMAIL='mock@example.org';
process.env.RESEND_API_KEY='mock';
const {handler}=require('../netlify/functions/east-registration');
const call=(body,admin=false)=>handler({httpMethod:'POST',body:JSON.stringify(body),headers:{authorization:admin?'test':'','content-type':'application/json'}});
module.exports={call,config,rows,sent};
const pp=require('../netlify/functions/_east-paypal');
const orders={};
let captures=0;
pp.paypal=async()=>({
  create:async (row,origin,mode)=>{
    assert(['card','applepay'].includes(mode));
    assert.match(origin,/^https:\/\/(?:cmc-pathway\.netlify\.app|pathway\.openbiblecmc\.org)$/);
    const id='TEST'+row.id.toUpperCase();
    orders[id]={id,status:'APPROVED',purchase_units:[{reference_id:row.id,amount:{currency_code:'USD',value:(row.total_cents/100).toFixed(2)},payments:{captures:[{id:'CAP-'+row.id,status:'COMPLETED',amount:{currency_code:'USD',value:(row.total_cents/100).toFixed(2)}}]}}]};
    return {id,links:[{rel:'payer-action',href:'https://www.sandbox.paypal.com/checkoutnow?token='+id}]};
  },
  get:async id=>{
    const order=structuredClone(orders[id]);
    if(order.status!=='COMPLETED')delete order.purchase_units[0].payments;
    return order;
  },
  capture:async row=>{captures++;orders[row.order_id].status='COMPLETED';return orders[row.order_id];}
});
process.env.PAYPAL_CLIENT_ID='test-client';
process.env.PAYPAL_CLIENT_SECRET='test-secret';
process.env.PAYPAL_ENV='sandbox';
if(require.main===module)(async()=>{
  for(const value of ['260','260.0','260.00'])assert(pp.matchesUSD({value,currency_code:'USD'},26000));
  for(const value of ['260.001','259.99','260e0','-260','',260])assert(!pp.matchesUSD({value,currency_code:'USD'},26000));
  assert(!pp.matchesUSD({value:'260',currency_code:'CAD'},26000));
  const invite=config.invite;
  const form={church:'Example',phone:'555-555-1234',children:0,notes:'',
    people:[{name:'Guest A',email:'a@example.org',lodging:'Shared room',pre:'none',ride:'Yes'}]};
  const check=async (action,args={},status=200,admin=false)=>{
    const r=await call({action,invite,...args},admin);assert.equal(r.statusCode,status,action+' '+r.body);return JSON.parse(r.body);
  };
  for(const action of ['list','review','add','retry','rotate','toggle','issue','revoke','inspect','reconcile','submit'])await check(action,{},403);
  assert(!JSON.stringify(await check('open',{invite:'b'.repeat(48)},403)).includes('mastervacationhomes.com'));
  const offer=await check('open');assert(!JSON.stringify(offer).includes('test-secret'));assert.match(offer.trip.houseUrl,/^https:\/\/mastervacationhomes\.com\/stay\//);
  await check('quote',{form:{...form,people:[]}},400);
  await check('quote',{form:{...form,people:[{...form.people[0],lodging:'Own lodging'}]}},400);
  await check('quote',{form:{...form,people:form.people.concat(form.people)}},400);
  assert.equal((await check('quote',{form})).total,41900);
  for(const phone of ['1234567','letters','12345678901234'])await check('quote',{form:{...form,phone}},400);
  assert.equal((await check('quote',{form:{...form,phone:'+44 20 7946 0958'}})).total,41900);
  await check('begin',{form,code:config.ticket_code,total:26000,returnOrigin:'https://an-untrusted-site.example'},400);
  const code=config.ticket_code;
  assert.equal((await check('quote',{form,code})).total,26000);
  await check('quote',{form,code:'unrecognized'},400);
  await check('begin',{form,code,total:0,review:{credit:26000}},409);
  const grant=await check('issue',{emails:['a@example.org','b@example.org']},200,true);
  await check('quote',{form,code:grant.code},400);
  form.people[0].lodging='King room';
  await check('quote',{form,code},400);
  form.people.push({...form.people[0],email:'b@example.org',name:'Guest B',pre:'ai'});
  form.children=1;
  // Explicit roommate pairs are validated, and legacy forms without pair fields still work.
  assert.equal((await check('quote',{form,code})).total,56100);
  form.people[0].roommate='b@example.org';
  await check('quote',{form,code},400);
  form.people[1].roommate='b@example.org';
  await check('quote',{form,code},400);
  form.people[1].roommate='a@example.org';
  assert.equal((await check('quote',{form,code})).total,56100);
  assert.equal((await check('quote',{form,code:grant.code})).total,4100);
  const order=await check('begin',{form,code:grant.code,total:4100,paymentMode:'card'});
  assert(!order.approval);
  assert.equal(rows[0].beds,3);assert.equal(rows[0].tickets,2);assert.equal(rows[0].form.people[0].roommate,'b@example.org');assert.equal(sent.length,0);
  await check('capture',{...order,key:'wrong'},403);
  await check('capture',{...order,order:'fake'},403);
  orders[order.order].payment_source={card:{authentication_result:{liability_shift:'NO',three_d_secure:{enrollment_status:'Y',authentication_status:'N'}}}};
  await check('capture',order,409);assert.equal(captures,0);
  orders[order.order].payment_source.card.authentication_result={liability_shift:'POSSIBLE',three_d_secure:{enrollment_status:'Y',authentication_status:'Y'}};
  const cap=orders[order.order].purchase_units[0].payments.captures[0];
  cap.amount.value='0.01';await check('capture',order,409);assert.equal(sent.length,0);
  cap.amount.currency_code='EUR';cap.amount.value='41.00';await check('status',order,409);
  cap.amount.currency_code='USD';cap.status='PENDING';await check('status',order,409);
  cap.status='COMPLETED';const receipt=await check('status',order);
  assert.equal(receipt.paid,4100);assert.equal(rows[0].review.credit,83800);
  assert.equal(receipt.stage,'Approved');assert.equal(captures,1);
  await check('capture',order);assert.equal(captures,1);assert.equal(sent.length,2);
  assert.equal(sent[0].to,'a@example.org');assert.equal(sent[1].to,'george@openbibleeast.org');
  form.people[1].pre='none';
  const free=await check('begin',{form,code:grant.code,total:0});
  assert.equal(free.paid,0);assert.equal(free.stage,'Approved');assert.equal(captures,1);
  await check('revoke',{id:grant.grant.id},200,true);await check('quote',{form,code:grant.code},400);
  // New wallet and guest checkouts must not be offered, even by a stale client.
  for(const paymentMode of [undefined,'redirect','wallet','guest']){
    const before=rows.length;await check('begin',{form,code,total:52000,paymentMode},400);assert.equal(rows.length,before);
  }
  const release=await check('begin',{form,code,total:52000,paymentMode:'card'});assert(!release.approval);await check('release',release);
  await check('capture',release,409);
  const apple=await check('begin',{form,code,total:52000,paymentMode:'applepay'});
  assert(!apple.approval);
  orders[apple.order].status='CREATED';await check('capture',apple,409);
  orders[apple.order].status='APPROVED';const appleReceipt=await check('capture',apple);
  assert.equal(appleReceipt.paid,52000);assert.equal(captures,2);
  await check('capture',apple);assert.equal(captures,2);
  rows.length=0; // Reset the mock occupancy before the recovery scenarios.
  // Expired holds with a real order stay visible without reserving space.
  const late=await check('begin',{form,code,total:52000,paymentMode:'card'});
  const held=rows.at(-1), priorEmails=sent.length;
  held.hold_until='2001-01-01T00:00:00Z';
  assert((await check('list',{},200,true)).rows.some(r=>r.id===held.id));
  await check('status',late,409);await check('capture',late,409);
  const duplicate=await check('begin',{form,code,total:52000,paymentMode:'card'},409);
  assert.match(duplicate.error,/earlier checkout/);assert.equal(rows.length,1);
  const read=await check('inspect',{id:held.id},200,true);
  assert.equal(read.captureStatus,'NONE');assert.equal(read.verified,false);
  assert.equal(captures,2);assert.equal(held.checkout,'held');
  const remote=orders[late.order], unit=remote.purchase_units[0];
  remote.status='COMPLETED';
  unit.payments.captures[0].status='PENDING';
  await check('status',late,409);
  unit.payments.captures[0].status='COMPLETED';
  unit.amount.value='0.01';await check('status',late,409);unit.amount.value='520.00';
  unit.reference_id='unrelated';await check('capture',late,409);unit.reference_id=held.id;
  assert.equal((await check('inspect',{id:held.id},200,true)).verified,true);
  assert.equal(held.checkout,'held');assert.equal(sent.length,priorEmails);
  await check('reconcile',{id:held.id,expected:'closed'},409,true);
  assert.equal((await check('reconcile',{id:held.id,expected:'paid'},200,true)).paid,52000);
  await check('status',late);assert.equal(captures,2);assert.equal(sent.length,priorEmails+2);
  // A completed order returned immediately by PayPal must never be recaptured.
  const complete=await check('begin',{form,code,total:52000,paymentMode:'card'});
  orders[complete.order].status='COMPLETED';
  assert.equal((await check('capture',complete)).paid,52000);assert.equal(captures,2);
  const pending=await check('begin',{form,code,total:52000,paymentMode:'card'});
  await check('status',pending,409);assert.equal(captures,2);
  orders[pending.order].status='COMPLETED';
  assert.equal((await check('status',pending)).paid,52000);assert.equal(captures,2);
  assert.match(checkoutUI,/verify'\).onclick=\(\)=>finish\('status'\)/);
  const abandoned=await check('begin',{form,code,total:52000,paymentMode:'card'});
  const stale=rows.at(-1);
  stale.hold_until='2001-01-01T00:00:00Z';
  orders[abandoned.order].status='CREATED';
  assert.equal((await check('inspect',{id:stale.id},200,true)).uncharged,true);
  orders[abandoned.order].status='APPROVED';
  await check('reconcile',{id:stale.id,expected:'closed'},409,true);
  assert.equal(stale.checkout,'held');
  orders[abandoned.order].status='VOIDED';
  await check('reconcile',{id:stale.id,expected:'closed'},200,true);
  assert.equal(stale.checkout,'expired');assert.equal(captures,2);
  delete process.env.PAYPAL_CLIENT_SECRET;await check('begin',{form,code,total:52000},503);
  await check('rotate',{},200,true);await check('open',{},403);
  await check('toggle',{active:false},200,true);await check('open',{invite:config.invite},410);
  console.log('Server totals, ticket and lodging codes, zero due, mocked PayPal, receipt, replay and access tests passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
