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
function readForm(f) {
  check(f && Array.isArray(f.people) && f.people.length && f.people.length<=12);
  const people = f.people.map(p => {
    check(p);
    return { name:clean(p.name), email:email(p.email), ticket:one(p.ticket,['OBE ticket','Own ticket']),
      lodging:one(p.lodging,['Shared room','Room with spouse','Own lodging']),
      pre:one(p.pre,['Interested','No','Undecided']), ride:one(p.ride,['Yes','No','Unsure']) };
  });
  check(new Set(people.map(p=>p.email)).size===people.length,'Please provide a separate email for each attendee.');
  const phone=clean(f.phone,35);
  check(/^[+().\d\s-]+$/.test(phone) && phone.replace(/\D/g,'').length>=7,'Please check the phone number.');
  const payer=one(f.payer,['Individual or family','Church','Discuss with OBE']);
  const form={people, church:clean(f.church), phone, contact:clean(f.contact), email:email(f.email), payer,
    billing:payer==='Church'?email(f.billing):'', notes:clean(f.notes,800,true),
    children:one(f.children,[0,1,2,3,4]), method:one(f.method,['PayPal invoice','Check','Undecided'])};
  const beds=people.filter(p=>p.lodging!=='Own lodging').length;
  check(!form.children || beds,'Please check the lodging request.');
  return {form,tickets:people.filter(p=>p.ticket==='OBE ticket').length,beds:beds+form.children,
    fingerprint:digest(JSON.stringify(people.map(p=>p.email).sort()))};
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
    check(!error.message?.includes('east_capacity'),'This would exceed 12 OBE tickets or 22 house guests. Adjust the request or waitlist it.',409);
    check(!error.message?.includes('east_rate'),'Too many requests. Please contact George for help.',429);
    check(!error.message?.includes('east_overlap'),'An attendee is already approved in another group. Check their email before approving.',409);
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
        from:process.env.FROM_EMAIL, to:guest?row.form.email:owner,reply_to:guest?owner:row.form.email,
        subject:guest?'Exponential 2027 • Request received · '+id:'New Exponential request · '+id,
        text:guest?[
          'Thank you for your interest in joining Open Bible East in Orlando!',
          'We received your request for '+row.form.people.length+' attendee(s). Your reference is '+id+'.',
          row.stage==='Waitlisted'?'Your group is on the waitlist.':'We’ll review ticket availability and room arrangements before confirming your group.',
          'Conference • March 18–20, 2027\nGroup lodging • March 17–20, 2027',
          'No payment is due now. We’ll follow up with availability and any costs. Please reply here if you need to change anything.',
          'Blessings,\nGeorge Williams\nOpen Bible East'
        ].join('\n\n'):[
          'A new group submitted request '+id+'.',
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
exports.handler=async event=>{
  try {
    check(event.httpMethod==='POST','Use POST.',405);
    check(event.body?.length<=25000 && !event.isBase64Encoded && /^application\/json\b/i.test(event.headers['content-type']||event.headers['Content-Type']||''),'Invalid request.');
    let b;
    try { b=JSON.parse(event.body); } catch {check(false);}
    check(b && typeof b.action==='string');
    const visitor=['open','submit'].includes(b.action);
    let db;
    if(visitor) db=adminClient();
    else {
      const {supabase,user,viewer}=await requireViewer(event,{leader:true});
      check(user.email?.toLowerCase()===owner && user.email_confirmed_at && viewer.account_role==='cmc_admin','Access restricted.',403);
      db=supabase;
    }
    const config=await result(db.from(settings).select('invite,active,closes_at').eq('id',1).single());
    if(visitor){
      check(typeof b.invite==='string' && /^[0-9a-f]{48}$/.test(b.invite) && timingSafeEqual(Buffer.from(b.invite),Buffer.from(config.invite)),'Please use the complete private link from Open Bible East.',403);
      check(config.active && Date.now()<Date.parse(config.closes_at),'Registration is closed. Please contact George.',410);
      if(b.action==='open') return reply(200,{open:true});
    }
    if(b.action==='submit'||b.action==='add'){
      const record=readForm(b.form);
      const ip=event.headers['x-nf-client-connection-ip']||'shared';
      record.source_hash=digest(config.invite+(visitor?ip:'admin'));
      const row=await result(db.from(requests).insert(record).select(select).single());
      if(!visitor) return reply(200,{row});
      await notify(db,row).catch(()=>{});
      return reply(200,{ref:row.id.slice(0,8).toUpperCase(),stage:row.stage,receipt:row.receipt});
    }
    if(b.action==='list'){
      const rows=await result(db.from(requests).select(select).order('created_at',{ascending:false}));
      return reply(200,{config,rows});
    }
    if(b.action==='rotate'||b.action==='toggle'){
      const patch=b.action==='rotate'?{invite:randomBytes(24).toString('hex')}:{active:one(b.active,[true,false])};
      return reply(200,{config:await result(db.from(settings).update(patch).eq('id',1).select().single())});
    }
    check(typeof b.id==='string' && /^[a-f\d-]{36}$/.test(b.id));
    if(b.action==='retry'){
      const row=await result(db.from(requests).select(select).eq('id',b.id).single());
      check(['Pending','Waitlisted'].includes(row.stage),'Only pending or waitlisted requests can be acknowledged.');
      return reply(200,{row:await notify(db,row)});
    }
    check(b.action==='review' && Number.isSafeInteger(b.revision));
    const patch={review:review(b.review),revision:b.revision+1,stage:one(b.stage,['Pending','Approved','Cancelled','Waitlisted'])};
    if(b.form) Object.assign(patch,readForm(b.form));
    const row=await result(db.from(requests).update(patch).eq('id',b.id).eq('revision',b.revision).select(select).maybeSingle());
    check(row,'This request changed. Refresh before saving.',409);
    return reply(200,{row});
  } catch(e){
    const code=e.publicStatus||([401,403].includes(e.statusCode)?e.statusCode:500);
    return reply(code,{error:e.publicStatus?e.message:code===500?'Unable to complete your request. Please try again or contact George.':'Please sign in with the East administrator account.'});
  }
};
