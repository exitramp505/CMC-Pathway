'use strict';
// Local tests only. No network, real user profiles, payments or outbound email.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const config={id:1,invite:'a'.repeat(48),active:true,closes_at:'2099-01-01'};
const rows=[],sent=[];
function from(table){
  const data=table==='cmc_east_expo'?[config]:rows;
  let filters=[],patch=null;
  const op={
    select(){return op;},eq(k,v){filters.push(x=>x[k]===v);return op;},
    insert(x){data.push({id:randomUUID(),stage:'Pending',created_at:new Date().toISOString(),revision:0,review:{},receipt:false,notice:false,...x});return op;},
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
if(require.main===module)(async()=>{
  const invite=config.invite;
  const form={contact:'Test',email:'test@example.org',church:'Example',phone:'555-555-1234',children:0,notes:'',
    payer:'Individual or family',method:'Check',people:[{name:'Attendee',email:'attendee@example.org',ticket:'OBE ticket',lodging:'Shared room',pre:'No',ride:'Yes'}]};
  for(const action of ['list','review','add','retry','rotate','toggle'])assert.equal((await call({action,invite})).statusCode,403);
  assert.equal((await call({action:'open',invite:'b'.repeat(48)})).statusCode,403);
  assert.equal((await call({action:'submit',invite,form:{...form,people:[]}})).statusCode,400);
  assert.equal((await call({action:'submit',invite,form:{...form,people:form.people.concat(form.people)}})).statusCode,400);
  const response=await call({action:'submit',invite,form,stage:'Approved',tickets:0});
  assert.equal(response.statusCode,200);assert.equal(rows[0].stage,'Pending');assert.equal(rows[0].tickets,1);
  assert.equal(sent.length,2);assert.equal(sent[0].to,form.email);assert.equal(sent[1].to,'george@openbibleeast.org');
  assert.deepEqual(Object.keys(JSON.parse(response.body)).sort(),['receipt','ref','stage']);
  const review={action:'review',stage:'Approved',id:rows[0].id,revision:0,review:{conference:0,lodging:22500,extras:0,paid:0,credit:5000,rooms:'A',memo:'',invoice:'',method:'Check'}};
  assert.equal((await call(review,true)).statusCode,200);
  assert.equal((await call(review,true)).statusCode,409);
  assert.equal((await call({...review,revision:1,review:{...review.review,credit:30000}},true)).statusCode,400);
  await call({action:'rotate'},true);assert.equal((await call({action:'open',invite})).statusCode,403);
  await call({action:'toggle',active:false},true);assert.equal((await call({action:'open',invite:config.invite})).statusCode,410);
  assert.equal(sent.length,2);
  console.log('Access, validation, privacy, receipts, review, link rotation and pause passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
