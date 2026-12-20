const { randomBytes, createHash, timingSafeEqual } = require('node:crypto');
const { adminClient, requireViewer } = require('./_event-access');
const { Resend } = require('resend');
const owner = 'george@openbibleeast.org';
const requests = 'cmc_east_requests';
const settings = 'cmc_east_expo';
const select = 'id,created_at,form,tickets,beds,stage,review,revision,receipt,notice';
const digest = v => createHash('sha256').update(v).digest('hex');
const reply = (statusCode, data) => ({statusCode, headers:{
  'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'private, no-store',
  'X-Content-Type-Options':'nosniff', 'X-Robots-Tag':'noindex, nofollow'
}, body:JSON.stringify(data)});
function check(ok, message='Please check your entries.', status=400) {
  if (!ok) throw Object.assign(new Error(message), { publicStatus:status });
}
function clean(s, max=120, optional=false) {
  check(typeof s==='string' && (optional || s.trim()) && s.trim().length<=max && !/[\x00-\x08\x0b-\x1f\x7f]/.test(s));
  return s.trim();
}
function one(s, list) { check(list.includes(s)); return s; }
function email(s) {
  const addr=clean(s,200).toLowerCase();
  check(/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(addr), 'Check each email address.');
  return addr;
}
const {tracks,rates}=require('./_east-options');
const pp=require('./_east-paypal');
const covers='cmc_east_coverage';
const full=select+',checkout,hold_until,order_id,capture_id,total_cents,pricing,coverage_id,refunds,refund_pending';
const ref=row=>row.id.slice(0,8).toUpperCase();
const usd=cents=>'$'+(cents/100).toFixed(2);
function readForm(f) {
  check(Array.isArray(f?.people) && f.people.length && f.people.length<=12);
  const people=f.people.map(p=>{
    check(p);
    const pre=one(p.pre,['none',...tracks.map(t=>t[0])]);
    return {name:clean(p.name),email:email(p.email),ticket:'OBE ticket',
      lodging:one(p.lodging,['Shared room','King room']),pre,
      track:tracks.find(t=>t[0]===pre)?.[1]||'None',ride:one(p.ride,['Yes','No','Unsure']),
      ...(p.roommate?{roommate:email(p.roommate)}:{})};
  });
  check(new Set(people.map(p=>p.email)).size===people.length,'Each attendee needs a different email address.');
  const phone=clean(f.phone,35);
  const digits=phone.replace(/\D/g,'');
  check(/^\+?[().\d\s-]+$/.test(phone) && (phone.startsWith('+')?digits.length>=7&&digits.length<=15:digits.length===10||/^1\d{10}$/.test(digits)),
    'Enter a 10-digit phone number or an international number beginning with +.');
  const kingGuests=people.filter(p=>p.lodging==='King room'),kings=kingGuests.length/2;
  check(Number.isInteger(kings),'Select the king room for both people sharing it.');
  check(people.every(p=>p.lodging==='King room'||!p.roommate),'Check the king-room pairing.');
  // Allow requests from older deployed forms, which provided an even number of king guests.
  if(!kingGuests.some(p=>p.roommate)){
    for(let i=0;i<kingGuests.length;i+=2){
      kingGuests[i].roommate=kingGuests[i+1].email;kingGuests[i+1].roommate=kingGuests[i].email;
    }
  }else{
    check(kingGuests.every(p=>p.roommate!==p.email&&kingGuests.some(q=>q.email===p.roommate&&q.roommate===p.email)),
      'Each king room needs two attendees paired with each other.');
  }
  const adults=people.length;
  const form={people,church:clean(f.church),phone,contact:people[0].name,email:people[0].email,
    notes:clean(f.notes||'',800,true),kings,children:people.length>1&&adults?one(f.children??0,[0,1,2,3,4]):0};
  return {form,tickets:people.length,beds:adults+form.children,fingerprint:digest(JSON.stringify(people.map(p=>p.email).sort()))};
}
async function price(db,b,config){
  const record=readForm(b.form),{people}=record.form;
  let grant=null;
  const codes=b.code?clean(b.code,60).toLowerCase().split(/[\s,;]+/).filter(Boolean):[];
  const unique=[...new Set(codes)];
  const roomCode=unique.find(c=>digest(c)==='20aa2f037dc6e752170329e95a80e1b1795e650df6a20d43a3e707636460e132');
  const ticketCode=unique.includes(config.ticket_code.toLowerCase());
  const other=unique.filter(c=>c!==roomCode&&c!==config.ticket_code.toLowerCase());
  check(other.length<=1,'Enter valid invitation codes.');
  if(other.length){
    grant=await result(db.from(covers).select('id,recipients').eq('active',true).eq('code_hash',digest(other[0])).maybeSingle());
    check(grant && grant.recipients.every(addr=>people.some(p=>p.email===addr)),
      'Please check your invitation, lodging selections and attendee emails, or contact George.');
  }
  check(!(roomCode&&grant),'Use either the lodging discount or personalized sponsorship, not both.');
  const covered=new Set(grant?.recipients||[]);
  if(roomCode){
    const first=people[0];
    check(first,'Choose lodging before applying the lodging code.');
    covered.add(first.email);
    if(first.lodging==='King room')covered.add(first.roommate);
  }
  const lines=people.map(p=>{
    const room=p.lodging==='King room'?rates.king/2:p.lodging==='Shared room'?rates.shared:0;
    return {room,credit:((ticketCode||grant||(roomCode&&covered.has(p.email)))?rates.admission:0)+(covered.has(p.email)?room:0),pre:p.pre==='none'?0:rates.pre,admission:rates.admission};
  });
  const sum=k=>lines.reduce((n,x)=>n+x[k],0);
  const total=sum('room')+sum('pre')+sum('admission')-sum('credit');
  const review={conference:sum('admission'),lodging:sum('room'),extras:sum('pre'),credit:sum('credit'),paid:0,
    method:total?'Unbilled':grant?'Sponsored':'Other',rooms:'',invoice:'',memo:''};
  return {...record,review,pricing:lines,total_cents:total,coverage_id:grant?.id||null};
}
function review(r) {
  check(r);
  const out={};
  for(const k of ['conference','lodging','extras','credit','paid']){
    check(Number.isSafeInteger(r[k]) && r[k]>=0 && r[k]<=10000000,'Check the dollar amounts.');
    out[k]=r[k];
  }
  check(out.credit<=out.conference+out.lodging+out.extras,'Assistance exceeds the total.');
  out.rooms=clean(r.rooms,400,true); out.memo=clean(r.memo,1000,true);
  out.invoice=clean(r.invoice,150,true);
  out.method=one(r.method,['Unbilled','PayPal','Check','Sponsored','Other']);
  return out;
}
async function result(q) {
  const {data,error}=await q;
  if(error) {
    check(!error.message?.includes('east_capacity'),'There isn’t enough space for that combination. Change lodging or join the waitlist without paying.',409);
    check(!error.message?.includes('east_code'),'This invitation code is unavailable. Contact George.',409);
    check(!error.message?.includes('east_expired'),'This checkout expired. Start again.',409);
    check(!error.message?.includes('east_rate'),'Too many requests. Please contact George for help.',429);
    check(!error.message?.includes('east_overlap'),'An attendee already has a reservation or pending payment. Check with George before trying again.',409);
    check(error.code!=='23505','A request for this group may already exist. Please contact George for changes.',409);
    throw error;
  }
  return data;
}
async function notify(db,row) {
  const id=row.id.slice(0,8).toUpperCase();
  const client=new Resend(process.env.RESEND_API_KEY || 'unconfigured');
  const flags={};
  await Promise.all(['receipt','notice'].map(async kind=>{
    if(row[kind] || !process.env.RESEND_API_KEY || !process.env.FROM_EMAIL) return;
    const guest=kind==='receipt';
    try {
      const send=await client.emails.send({
        from:'Church Multiplication Collective <'+process.env.FROM_EMAIL.replace(/^.*<([^>]+)>\s*$/,'$1').trim()+'>', to:guest?row.form.email:owner,replyTo:guest?owner:row.form.email,
        subject:guest?'Exponential 2027 • Registration update':'New Exponential request · '+id,
        text:guest?[
          'Thank you for your interest in joining Open Bible East in Orlando!',
          'We received your request for '+row.form.people.length+' attendee(s).',
          row.stage==='Waitlisted'?'Your group is on the waitlist. No payment was taken.':row.stage==='Approved'?
          'Your Open Bible East registration is confirmed. '+(row.review.paid?'Received '+usd(row.review.paid)+' via PayPal.':'No payment is due.'):'Your request is under review.',
          row.form.people.map(p=>[p.name,p.lodging+(p.roommate?' with '+(row.form.people.find(q=>q.email===p.roommate)?.name||'roommate'):''),p.track && p.track!=='None'?'Pre-conference request — '+p.track:''].filter(Boolean).join(' · ')).join('\n'),
          'Conference • March 18–20, 2027\nGroup lodging • March 17–20, 2027',
          'OBE coordinates the official tickets and any workshop requests. Please reply if you need to change anything.',
          'Blessings,\nGeorge Williams\nOpen Bible East'
        ].join('\n\n'):[
          'Open Bible East · '+row.stage+' · '+id+'.',
          row.form.people.length+' attendee(s) • '+row.tickets+' OBE ticket(s) • '+row.beds+' house guest(s)',
          'Review in CMC Pathway\n'+(process.env.DEPLOY_URL||'https://pathway.openbiblecmc.org')+'/east-admin.html'
        ].join('\n\n')
      },{idempotencyKey:'east-27-'+row.id+'-'+kind});
      if(send.data?.id) flags[kind]=true;
    } catch { /* A saved request remains available for a manual retry. */ }
  }));
  if(Object.keys(flags).length) {
    const {error}=await db.from(requests).update(flags).eq('id',row.id);
    if(!error) Object.assign(row,flags);
  }
  return row;
}
async function finish(db,row){
  if(!row.notice||!row.receipt)await notify(db,row).catch(()=>{});
  return reply(200,{ref:ref(row),stage:row.stage,receipt:row.receipt,paid:row.review.paid,total:row.total_cents});
}
function paymentOrigin(value){
  const origin=value||'https://pathway.openbiblecmc.org';
  check(typeof origin==='string'&&/^https:\/\/(?:pathway\.openbiblecmc\.org|(?:[a-f0-9]{24}--|main--)?cmc-pathway\.netlify\.app)$/.test(origin),
    'Please start checkout from the Open Bible East registration page.');
  return origin;
}
async function checkout(db,b,config,ip){
  const {enabled,client,sandbox}=pp.config();
  if(b.action==='open'){
    const ticketIncluded=typeof b.code==='string' && b.code.toUpperCase()===config.ticket_code;
    return reply(200,{open:true,tracks,rates,client,sandbox,ticketIncluded,trip:{houseUrl:'https://mastervacationhomes.com/stay/6265-sand-skipper-road-396882'}});
  }
  if(['quote','begin','waitlist'].includes(b.action)){
    const record=await price(db,b,config);
    
    if(b.action!=='quote')check(b.total===record.total_cents,'The total changed. Please review your registration again.',409);
    const wait=b.action==='waitlist', owing=record.total_cents>0;
    {
      const held=await result(db.from(requests).select('stage,checkout,tickets,beds,form,hold_until,order_id'));
      // A previously submitted order may still have money attached even after the
      // space hold expires. Never open a new payment from another browser in that case.
      if(b.action==='begin' && owing){
        const emails=new Set(record.form.people.map(p=>p.email));
        const unresolved=held.some(r=>r.order_id && ['held','capturing'].includes(r.checkout) &&
          r.form.people.some(p=>emails.has(p.email.toLowerCase())));
        check(!unresolved,'An earlier checkout needs review. Please contact George before paying again.',409);
      }
      const live=held.filter(r=>r.stage==='Approved'||r.checkout==='capturing'||(r.checkout==='held'&&Date.parse(r.hold_until)>Date.now()));
      const sum=fn=>live.reduce((n,x)=>n+fn(x),0);
      const fullCapacity=sum(r=>r.tickets)+record.tickets>config.ticket_limit||sum(r=>r.beds)+record.beds>config.guest_limit||sum(r=>r.form.kings||0)+record.form.kings>5;
      if(b.action==='quote')return reply(200,{lines:record.pricing,total:record.total_cents,waitlist:fullCapacity});
      if(wait)check(fullCapacity,'Space is available. Please try checkout again.');
      else check(!fullCapacity,'There is not enough space. Please join the waitlist without paying.',409);
    }
    check(wait||!owing||enabled,'Online payment is not available yet. Please contact George.',503);
    // New payments use only expanded-checkout card fields or Apple Pay.
    // Previously started orders can still be captured or reconciled safely.
    if(owing&&!wait)check(['card','applepay'].includes(b.paymentMode),'Reload the registration and choose a credit or debit card or Apple Pay.');
    const mode=owing&&!wait?b.paymentMode:null;
    const origin=owing&&!wait?paymentOrigin(b.returnOrigin):null;
    const key=randomBytes(32).toString('hex');
    record.source_hash=digest(config.invite+ip);
    if(wait)Object.assign(record,{stage:'Waitlisted',checkout:'manual',coverage_id:null});
    else if(owing)Object.assign(record,{stage:'Pending',checkout:'held',hold_until:new Date(Date.now()+15*60000).toISOString(),
      payment_key:digest(key),fingerprint:digest(record.fingerprint+key)});
    else Object.assign(record,{stage:'Approved',checkout:'covered'});
    const row=await result(db.from(requests).insert(record).select(full).single());
    if(wait||!owing)return finish(db,row);
    try {
      const provider=await pp.paypal();
      const order=await provider.create(row,origin,mode);
      check(order.id && /^[A-Z0-9-]{5,40}$/.test(order.id));
      await result(db.from(requests).update({order_id:order.id}).eq('id',row.id).eq('checkout','held').select('id').single());
      return reply(200,{id:row.id,order:order.id,key});
    }catch{
      await db.from(requests).update({checkout:'expired',stage:'Cancelled'}).eq('id',row.id).eq('checkout','held');
      check(false,'Unable to start payment. No charge was made. Please contact George.',503);
    }
  }
  check(typeof b.id==='string'&&/^[a-f0-9-]{36}$/.test(b.id));
  const admin=['inspect','reconcile'].includes(b.action);
  let row=await result(db.from(requests).select(full+',payment_key').eq('id',b.id).maybeSingle());
  check(row && row.order_id && (admin || (typeof b.key==='string' && row.payment_key===digest(b.key) && row.order_id===b.order)),'Checkout unavailable.',403);
  if(b.action==='inspect'&&row.checkout==='paid')return reply(200,{recorded:true});
  if(row.checkout==='paid')return finish(db,row);
  if(b.action==='release'){
    check(row.checkout==='held','Check payment status before starting over.',409);
    await result(db.from(requests).update({checkout:'expired',stage:'Cancelled'}).eq('id',row.id).eq('checkout','held').select('id').single());
    return reply(200,{released:true});
  }
  check(['held','capturing'].includes(row.checkout),'Please contact George before making another payment.',409);
  const unresolved='We can’t confirm your payment yet. Please do not pay again. Contact George with reference '+ref(row)+'.';
  let provider,order;
  try{
    provider=await pp.paypal();
    order=await provider.get(row.order_id);
    // The card callback can arrive before the order read reflects approval.
    if(b.action==='capture' && row.checkout==='held'){
      for(const delay of [400,1000,2000]){
        if(order?.id!==row.order_id || !['CREATED','SAVED','PAYER_ACTION_REQUIRED'].includes(order.status) ||
           Date.parse(row.hold_until)<=Date.now()+delay)break;
        await new Promise(resolve=>setTimeout(resolve,delay));
        order=await provider.get(row.order_id);
      }
    }
  }catch{check(false,unresolved,409);}
  const unit=order?.purchase_units?.[0];
  check(order?.id===row.order_id && order.purchase_units?.length===1 &&
    unit?.reference_id===row.id && pp.matchesUSD(unit.amount,row.total_cents),unresolved,409);
  const payments=unit.payments?.captures||[];
  const uncharged=!unit.payments?.authorizations?.length && (
    (payments.length===1 && ['DECLINED','FAILED'].includes(payments[0].status)) ||
    (!payments.length && (order.status==='VOIDED'||(row.checkout==='held' &&
      Date.parse(row.hold_until)<=Date.now() && ['CREATED','SAVED'].includes(order.status)))));
  let capture=pp.verified(row,order);
  // Admin inspection never writes a registration, sends a receipt or moves money.
  if(b.action==='inspect'){
    return reply(200,{verified:!!capture,uncharged,orderStatus:order.status,
      captureStatus:payments.length===1?payments[0].status:payments.length?'MULTIPLE':'NONE'});
  }
  if(admin && b.expected)check(b.expected===(capture?'paid':'closed'),'Payment changed. Check with PayPal again.',409);
  if(!capture && admin && uncharged && b.expected==='closed'){
    await result(db.from(requests).update({checkout:'expired',stage:'Cancelled'}).eq('id',row.id).eq('checkout',row.checkout).select('id').single());
    return reply(200,{released:true});
  }
  // Only the initial, explicitly authorized checkout may initiate a capture.
  // Status, reloads, and admin reconciliation only look up existing payments.
  if(!capture && b.action==='capture' && row.checkout==='held' && order.status==='APPROVED' && payments.length===0 && !unit.payments?.authorizations?.length){
    check(Date.parse(row.hold_until)>Date.now(),unresolved,409);
    check(pp.cardAuthenticationAllowed(order),'Card authentication could not be verified. Please contact George before trying again.',409);
    const locked=await db.from(requests).update({checkout:'capturing',stage:'Pending'}).eq('id',row.id).eq('checkout','held').select(full).maybeSingle();
    check(!locked.error && locked.data,unresolved,409);
    row=locked.data;
    try{
      capture=pp.verified(row,await provider.capture(row));
    }catch{ /* A timeout may follow a successful capture. Check the same order. */ }
    if(!capture){
      try{capture=pp.verified(row,await provider.get(row.order_id));}catch{}
    }
  }
  check(capture,unresolved,409);
  // A verified existing payment may arrive after a hold lapses. Updating stage
  // invokes the database capacity and attendee checks even for a late payment.
  const saved=await db.from(requests).update({stage:'Approved',checkout:'paid',capture_id:capture,
    review:{...row.review,method:'PayPal',invoice:capture,paid:row.total_cents}})
    .eq('id',row.id).eq('checkout',row.checkout).eq('order_id',row.order_id).select(full).maybeSingle();
  if(saved.error || !saved.data){
    const latest=await result(db.from(requests).select(full).eq('id',row.id).maybeSingle());
    if(latest?.checkout==='paid' && latest.capture_id===capture)return finish(db,latest);
    check(false,'Payment received. We need to confirm your space manually. Please do not pay again. Contact George with reference '+ref(row)+'.',409);
  }
  return finish(db,saved.data);

}

exports.handler=async event=>{
  try {
    check(event.httpMethod==='POST','Use POST.',405);
    check(event.body?.length<=25000 && !event.isBase64Encoded && /^application\/json\b/i.test(event.headers['content-type']||event.headers['Content-Type']||''),'Invalid request.');
    let b;
    try { b=JSON.parse(event.body); } catch {check(false);}
    check(b && typeof b.action==='string');
    const visitor=['open','quote','begin','waitlist','capture','release','status'].includes(b.action);
    let db;
    if(visitor) db=adminClient();
    else {
      const {supabase,user,viewer}=await requireViewer(event,{leader:true});
      check(user.email?.toLowerCase()===owner && user.email_confirmed_at && viewer.account_role==='cmc_admin','Access restricted.',403);
      db=supabase;
    }
    const config=await result(db.from(settings).select('invite,active,closes_at,ticket_code,ticket_limit,guest_limit').eq('id',1).single());
    if(visitor){
      check(typeof b.invite==='string' && /^(?:[0-9a-f]{24}|[0-9a-f]{48})$/.test(b.invite) && config.invite.length>=b.invite.length && timingSafeEqual(Buffer.from(b.invite),Buffer.from(config.invite.slice(0,b.invite.length))),'Please use the complete private link from Open Bible East.',403);
      if(!['capture','status','release'].includes(b.action)) check(config.active && Date.now()<Date.parse(config.closes_at),'Registration is closed. Please contact George.',410);
      return await checkout(db,b,config,event.headers['x-nf-client-connection-ip']||'shared');
    }
    if(['inspect','reconcile'].includes(b.action))return await checkout(db,b,config,'admin');
    if(b.action==='add'){
      const record=await price(db,b,config);
      record.source_hash=digest(config.invite+'admin');
      return reply(200,{row:await result(db.from(requests).insert(record).select(full).single())});
    }
    if(b.action==='issue'){
      check(Array.isArray(b.emails)&&b.emails.length>0&&b.emails.length<=12);
      const recipients=[...new Set(b.emails.map(email))];
      const code=randomBytes(8).toString('hex');
      const grant=await result(db.from(covers).insert({code_hash:digest(code),recipients}).select('id,recipients,active').single());
      return reply(200,{grant,code});
    }
    if(b.action==='revoke'){
      check(typeof b.id==='string' && /^[a-f0-9-]{36}$/.test(b.id));
      await result(db.from(covers).update({active:false}).eq('id',b.id).select('id').single());
      return reply(200,{revoked:true});
    }
    if(b.action==='list'){
      const rows=await result(db.from(requests).select(full).order('created_at',{ascending:false}));
      const grants=await result(db.from(covers).select('id,recipients,active').order('created_at',{ascending:false}));
      return reply(200,{config,grants,tracks,rates,paypal:pp.config().enabled,sandbox:pp.config().sandbox,
        rows:rows.filter(r=>r.checkout!=='expired'&&(r.checkout!=='held'||r.order_id||Date.parse(r.hold_until)>Date.now()))});
    }
    if(b.action==='capacity'){
      check([b.ticket_limit,b.guest_limit].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=10000),'Enter valid capacity limits.');
      return reply(200,{config:await result(db.from(settings).update({ticket_limit:b.ticket_limit,guest_limit:b.guest_limit}).eq('id',1).select().single())});
    }
    if(b.action==='rotate'||b.action==='toggle'){
      const patch=b.action==='rotate'?{invite:randomBytes(24).toString('hex')}:{active:one(b.active,[true,false])};
      return reply(200,{config:await result(db.from(settings).update(patch).eq('id',1).select().single())});
    }
    check(typeof b.id==='string' && /^[a-f\d-]{36}$/.test(b.id));
    if(b.action==='cancel'){
      const row=await result(db.from(requests).select(full).eq('id',b.id).single());
      check(row.stage!=='Cancelled','Already cancelled.');
      check(!row.refund_pending&&!['held','capturing'].includes(row.checkout),'Resolve the payment first.');
      check(b.revision===row.revision,'Refresh before cancelling.',409);
      const reason=clean(b.reason,300);
      const memo=[row.review.memo,'Cancelled '+new Date().toISOString()+': '+reason].filter(Boolean).join('\n').slice(-1000);
      const saved=await result(db.from(requests).update({stage:'Cancelled',review:{...row.review,memo},revision:row.revision+1}).eq('id',row.id).eq('revision',row.revision).is('refund_pending',null).select(full).maybeSingle());
      check(saved,'Registration changed. Refresh.',409);
      return reply(200,{row:saved});
    }
    if(b.action==='refund'){
      let row=await result(db.from(requests).select(full).eq('id',b.id).single());
      check(row.checkout==='paid'&&row.capture_id,'No captured online payment.');
      let p=row.refund_pending;
      if(!p){
        check(b.revision===row.revision,'Refresh before issuing a refund.',409);
        check(Number.isSafeInteger(b.amount)&&b.amount>0&&b.amount<=row.review.paid,'Invalid refund amount.');
        check(!b.cancel||b.amount===row.review.paid,'Cancellation requires refunding the remaining payment.');
        p={key:randomBytes(16).toString('hex'),amount:b.amount,reason:clean(b.reason,300),cancel:!!b.cancel,created:new Date().toISOString()};
        row=await result(db.from(requests).update({refund_pending:p,revision:row.revision+1}).eq('id',row.id).eq('revision',row.revision).is('refund_pending',null).select(full).maybeSingle());
        check(row,'Another operation is in progress. Refresh.',409);
      }
      const provider=await pp.paypal();
      check(p.provider_id||Date.now()-Date.parse(p.created)<5*3600000,'Refund needs manual PayPal reconciliation. Do not issue another refund.',409);
      let refund;
      try{refund=p.provider_id?await provider.getRefund(p.provider_id):await provider.refund(row,p);}
      catch{check(false,'Refund outcome unknown. Refresh and resume the existing refund; do not issue another.',409);}
      check(refund.id&&refund.amount?.currency_code==='USD'&&refund.amount.value===(p.amount/100).toFixed(2),'Refund requires manual reconciliation.',409);
      if(refund.status!=='COMPLETED'){
        await result(db.from(requests).update({refund_pending:{...p,provider_id:refund.id,status:refund.status}}).eq('id',row.id).eq('revision',row.revision));
        return reply(200,{pending:true});
      }
      const entry={...p,provider_id:refund.id,status:'COMPLETED',completed:new Date().toISOString()};
      const saved=await result(db.from(requests).update({refunds:[...(row.refunds||[]),entry],refund_pending:null,review:{...row.review,paid:row.review.paid-p.amount},stage:p.cancel?'Cancelled':row.stage,revision:row.revision+1}).eq('id',row.id).eq('revision',row.revision).select(full).maybeSingle());
      check(saved,'Refund processed; refresh to reconcile.',409);
      let emailed=false;
      try{const mail=await new Resend(process.env.RESEND_API_KEY).emails.send({from:'Church Multiplication Collective <'+process.env.FROM_EMAIL.replace(/^.*<([^>]+)>\s*$/,'$1').trim()+'>',to:row.form.email,replyTo:owner,subject:'Exponential 2027 refund confirmation',text:'Your refund of '+usd(p.amount)+' has been issued to your original payment method.'+(p.cancel?' Your registration has been cancelled.':' Your registration remains active.')},{idempotencyKey:'east-refund-'+p.key});emailed=!!mail.data?.id;}catch{}
      return reply(200,{row:saved,emailed});
    }
    if(b.action==='retry'){
      const row=await result(db.from(requests).select(full).eq('id',b.id).single());
      check(row.stage!=='Cancelled','This registration has been cancelled.');
      return reply(200,{row:await notify(db,row)});
    }
    check(b.action==='review' && Number.isSafeInteger(b.revision));
    const patch={review:review(b.review),revision:b.revision+1,stage:one(b.stage,['Pending','Approved','Cancelled','Waitlisted'])};
    const original=await result(db.from(requests).select(full).eq('id',b.id).single());
    check(!original.refund_pending,'Resolve the pending refund before editing.');
    check(!['held','capturing'].includes(original.checkout),'Checkout is still in progress.');
    if(['paid','covered'].includes(original.checkout)){
      check(!b.form && patch.stage===original.stage,'Contact the payer before changing a completed booking.');
      patch.review={...original.review,rooms:patch.review.rooms,memo:patch.review.memo};
    }else if(b.form)Object.assign(patch,readForm(b.form));
    const row=await result(db.from(requests).update(patch).eq('id',b.id).eq('revision',b.revision).eq('checkout',original.checkout).select(full).maybeSingle());
    check(row,'This request changed. Refresh before saving.',409);
    return reply(200,{row});
  } catch(e){
    const code=e.publicStatus||([401,403].includes(e.statusCode)?e.statusCode:500);
    return reply(code,{error:e.publicStatus?e.message:code===500?'Unable to complete your request. Please try again or contact George.':'Please sign in with the East administrator account.'});
  }
};
