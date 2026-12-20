'use strict';
(async()=>{
  let config, grants=[], rows=[], busy=false, dirty=false;
  const money=n=>(n/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
  const keys={conference:'Conference',lodging:'Lodging',extras:'Pre-conference / extras',credit:'OBE assistance',paid:'Payment received'};
  const balance=r=>(r.conference||0)+(r.lodging||0)+(r.extras||0)-(r.credit||0)-(r.paid||0);
  const status=(s,fail=false)=>{$('#status').textContent=s;$('#status').setAttribute('role',fail?'alert':'status');};
  const call=async body=>{
    const session=await dcAuth.getCurrentSession();
    if(!session?.access_token){location.replace('/login.html');throw Error('Please sign in to Pathway.');}
    return api(body,session.access_token);
  };
  async function run(action){
    if(busy)return;busy=true;
    status('Working…');
    try{const msg=await action();status(msg||'');}
    catch(e){status(e.message,true);$('#status').scrollIntoView({block:'nearest'});}
    finally{busy=false;}
  }
  function links(){
    const past=Date.parse(config.closes_at)<=Date.now();
    const pill=$('#state');
    pill.textContent=past?'Closed':config.active?'Open':'Paused';
    pill.dataset.kind=past?'closed':config.active?'open':'paused';
    $('#toggle').textContent=config.active?'Pause requests':'Resume requests';
    $('#toggle').disabled=past;
    const url=location.origin+'/expo#'+config.invite.slice(0,24);
    $('#ticketCode').value=config.ticket_code;
    $('#link').value=url;$('#preview').href=$('#link').value;
  }
  const elapsed=row=>row.checkout==='held' && Date.parse(row.hold_until)<=Date.now();
  function stats(){
    const approved=rows.filter(r=>r.stage==='Approved'||r.checkout==='capturing'||(r.checkout==='held'&&!elapsed(r)));
    const sum=f=>approved.reduce((n,r)=>n+f(r),0);
    const pending=rows.filter(r=>r.stage==='Pending'&&r.checkout==='manual').length;
    const waiting=rows.filter(r=>r.stage==='Waitlisted').length;
    $('#stats').innerHTML=[
      [sum(r=>r.tickets)+' / '+config.ticket_limit,'Tickets'],
      [sum(r=>r.beds)+' / '+config.guest_limit,'House guests'],
      [pending+' to review',waiting+' waitlisted'],
      [money(sum(r=>r.stage==='Approved'?Math.max(0,balance(r.review)):0)),'Due']
    ].map(([v,l])=>'<div><strong>'+esc(v)+'</strong>'+esc(l)+'</div>').join('');
    const paid=rows.reduce((n,r)=>n+(r.review.paid||0),0);
    const refunded=rows.reduce((n,r)=>n+(r.refunds||[]).reduce((a,p)=>a+p.amount,0),0);
    $('#ledger').textContent='Payments received '+money(paid)+' · Refunds '+money(refunded);
  }
  function badge(row){
    const due=balance(row.review);
    const head=row.tickets+' ticket'+(row.tickets===1?'':'s')+' · '+row.beds+' staying';
    if(row.stage==='Cancelled')return 'Cancelled · archived';
    if(elapsed(row))return 'Payment unverified · no space held';
    if(row.checkout==='held')return 'Checkout open · '+head;
    if(row.checkout==='capturing')return 'Verifying payment · '+head;
    if(row.checkout==='covered')return 'Covered · '+head;
    if(row.checkout==='paid')return 'Paid '+money(row.review.paid)+(due>0?' · '+money(due)+' due':'')+' · '+head;
    return row.stage+' · '+head+' · '+(due<0?'Overpaid '+money(-due):money(due)+' due');
  }
  function renderRow(row){
    const r=row.review, title=row.form.church+' · '+row.form.contact;
    const el=document.createElement('details');
    el.className='request';
    const code=row.id.slice(0,8).toUpperCase();
    const when=new Date(row.created_at).toLocaleDateString('en-US');
    el.innerHTML='<summary><span class="who">'+esc(title)+'</span><span class="badge">'+esc(badge(row))+'</span></summary>'+
      '<div class="request-body">'+
      '<p class="muted">'+code+' · '+when+' · Receipt '+(row.receipt?'sent':'unsent')+' · Admin notice '+(row.notice?'sent':'unsent')+'</p>'+
      '<details class="fold"><summary>Attendees <span>'+(row.form.people||[]).length+'</span></summary>'+
      '<div class="info">'+describe(row.form)+'</div><div class="buttons"><button type="button" class="secondary edit">Edit attendee details</button><button type="button" class="secondary retry">Send missing receipts</button></div>'+
      '<div class="correction"></div></details>'+
      '<form><details class="fold review"><summary>Charges and payment</summary><div class="line grid">'+
      selectField('stage','Request status',['Pending','Approved','Waitlisted','Cancelled'],row.stage)+
      field('rooms','Room / bed assignments',r.rooms,'text',400,true)+
      selectField('payment','Payment method',['Unbilled','PayPal','Check','Sponsored','Other'],r.method)+
      Object.entries(keys).map(([k,label])=>'<label>'+label+' ($)<input name="'+k+'" type="number" min="0" max="100000" step="0.01" inputmode="decimal" required value="'+((r[k]||0)/100).toFixed(2)+'"></label>').join('')+
      field('invoice','Invoice or check reference',r.invoice,'text',150,true)+
      '<label class="full">Internal notes<textarea name="memo" rows="2" maxlength="1000">'+esc(r.memo)+'</textarea></label>'+
      '<output class="full"></output></div><div class="buttons"><button>Save review</button><button class="secondary bill" type="button">Copy invoice details</button></div><p class="muted">Enter the total received so far. Refund card payments with Issue refund. Do not enter card or bank numbers.</p></details></form></div>';
    if(['held','capturing'].includes(row.checkout)){
      $('form',el).remove();$('.buttons',el).remove();
      const msg=document.createElement('p');
      msg.textContent=(elapsed(row)?'Hold expired. No space reserved.':row.checkout==='held'?
        'Checkout open until '+new Date(row.hold_until).toLocaleTimeString():'Payment verification pending')+
        ' · '+money(row.total_cents)+(row.order_id?' · PayPal order '+row.order_id:'');
      const body=$('.request-body',el);body.append(msg);
      if(row.order_id){
        const verify=document.createElement('button');verify.type='button';verify.textContent='Check with PayPal';
        const info=document.createElement('p');info.setAttribute('role','status');
        const record=document.createElement('button');record.type='button';record.hidden=true;
        verify.onclick=()=>run(async()=>{
          record.hidden=true;info.textContent='';
          const result=await call({action:'inspect',id:row.id});
          if(result.recorded){info.textContent='Payment already recorded. Refresh to see the registration.';return;}
          info.textContent='PayPal order: '+result.orderStatus+' · Capture: '+result.captureStatus;
          const closed=(result.orderStatus==='VOIDED'&&result.captureStatus==='NONE')||
            ['FAILED','DECLINED'].includes(result.captureStatus);
          if(!result.verified&&!closed){
            info.textContent+=' · Payment unverified. Do not ask the guest to pay again until resolved.';return;
          }
          record.textContent=result.verified?'Confirm registration and send receipt':'Close unpaid checkout';
          record.hidden=false;
          record.onclick=()=>run(async()=>{
            if(dirty)return 'Save or discard edits first.';
            if(!confirm(record.textContent+' for '+title+'? This will not charge the guest.'))return;
            const saved=await call({action:'reconcile',id:row.id,expected:result.verified?'paid':'closed'});
            await load();return saved.released?'Unpaid order closed.':'Payment recorded. Registration confirmed.';
          });
        });
        body.append(verify,info,record);
      }
      return el;
    }
    const form=$('form',el),value=n=>$('[name="'+n+'"]',$('.line.grid',form)).value;
    let edit;
    $('.edit',el).onclick=()=>{
      edit=mount($('.correction',el),row.form);
      $('.info',el).hidden=true;$('.edit',el).hidden=true;
    };
    const retry=$('.retry',el);
    retry.hidden=(row.receipt&&row.notice)||row.stage==='Cancelled';
    retry.onclick=()=>{
      if(!confirm('Send missing request acknowledgments for '+title+'?'))return;
      run(async()=>{
        const {row:saved}=await call({action:'retry',id:row.id});
        row.receipt=saved.receipt;row.notice=saved.notice;
        retry.hidden=row.receipt&&row.notice;
        $('p.muted',el).textContent=code+' · '+when+' · Receipt '+(row.receipt?'sent':'unsent')+' · Admin notice '+(row.notice?'sent':'unsent');
        return retry.hidden?'Both emails accepted.':'Some email could not be sent. Verify sender settings.';
      });
    };
    const data=()=>({rooms:value('rooms'),method:value('payment'),invoice:value('invoice'),memo:value('memo'),
      ...Object.fromEntries(Object.keys(keys).map(k=>[k,Math.round(Number(value(k))*100)]))});
    function calc(){
      const x=data(), b=row.stage==='Cancelled'?0:balance(x);
      $('output',el).textContent='After assistance '+money(b+x.paid)+' · '+(b<0?'Overpayment '+money(-b):'Balance '+money(b));
    }
    form.oninput=()=>{dirty=true;calc();};calc();
    $('.bill',el).onclick=()=>run(async()=>{
      if(row.stage!=='Approved'||form.elements.stage.value!=='Approved')return 'Approve and save the request before invoicing.';
      if(JSON.stringify(data())!==JSON.stringify({...data(),...row.review})||edit)return 'Save your changes first.';
      const info=row.form;
      if(balance(r)<=0)return 'This group has no outstanding balance.';
      const lines=['Exponential 2027 · OBE · '+code,info.church,info.billing||info.email,info.people.map(p=>p.name).join(', ')];
      for(const [k,l] of Object.entries(keys))if(r[k])lines.push(l+' '+money(['credit','paid'].includes(k)?-r[k]:r[k]));
      lines.push('Balance due '+money(balance(r)));
      await navigator.clipboard.writeText(lines.join('\n'));return 'Invoice details copied.';
    });
    if(['paid','covered'].includes(row.checkout)){
      $('.edit',el).hidden=$('.bill',el).hidden=true;
      for(const input of all('input,select',form)) if(input.name!=='rooms')input.disabled=true;
    }
    const tail=document.createElement('div');tail.className='buttons';
    if(row.checkout==='paid'){
      const history=row.refunds||[];
      if(history.length){
        const section=document.createElement('details');section.className='fold';
        section.innerHTML='<summary>Refund history <span>'+history.length+'</span></summary><p>Refunded '+money(history.reduce((n,p)=>n+p.amount,0))+' · Net payment '+money(r.paid)+'</p>'+history.map(p=>'<p>'+esc(money(p.amount)+' · '+p.completed+' · '+p.reason)+'</p>').join('');
        $('.request-body',el).append(section);
      }
      if(r.paid>0||row.refund_pending){
        const button=document.createElement('button');button.type='button';button.className='secondary';button.textContent=row.refund_pending?'Resume pending refund':'Issue refund';
        button.onclick=()=>{
          if(dirty){status('Save or discard edits first.',true);return;}
          let payload={action:'refund',id:row.id,revision:row.revision};
          if(!row.refund_pending){
            const input=prompt('Refund amount in dollars (maximum '+money(r.paid)+')',(r.paid/100).toFixed(2));
            if(input===null)return;
            if(!/^\d+(\.\d{1,2})?$/.test(input)||Number(input)<=0||Math.round(Number(input)*100)>r.paid){status('Invalid refund amount.',true);return;}
            payload.amount=Math.round(Number(input)*100);
            payload.reason=prompt('Reason for refund');if(!payload.reason?.trim())return;
            payload.cancel=payload.amount===r.paid&&confirm('Cancel this registration and release its spaces?');
            if(!confirm('Issue '+money(payload.amount)+' to the original payment method? '+(payload.cancel?'Registration will be cancelled.':'Registration stays active; refunded money becomes outstanding balance.')))return;
          }else if(!confirm('Resume the existing refund without creating a new request?'))return;
          run(async()=>{const result=await call(payload);await load();return result.pending?'Refund pending at PayPal. Resume later.':result.emailed?'Refund completed and email sent.':'Refund completed; email delivery not confirmed.';});
        };tail.append(button);
      }
    }
    if(row.stage!=='Cancelled'){
      const cancel=document.createElement('button');cancel.type='button';cancel.className='secondary';cancel.textContent='Cancel and archive';
      cancel.disabled=!!row.refund_pending;
      cancel.onclick=()=>{
        if(dirty){status('Save or discard edits first.',true);return;}
        const reason=prompt('Reason for cancellation');if(!reason?.trim())return;
        if(!confirm('Cancel this registration and release its tickets and lodging? No refund will be issued. Payment history will be retained.'))return;
        run(async()=>{await call({action:'cancel',id:row.id,revision:row.revision,reason});await load();return 'Registration cancelled and archived.';});
      };tail.append(cancel);
    }else{
      for(const control of all('input,select,textarea,button',form))control.disabled=true;
      $('.edit',el).hidden=true;
    }
    if(tail.childElementCount)$('.request-body',el).append(tail);
    form.onsubmit=e=>{
      e.preventDefault();
      if(edit){
        const issues=edit.issues();
        if(issues.length){status(issues[0].message,true);issues[0].control?.focus();return;}
      }
      const reviewOpen=$('.review',el).open;
      run(async()=>{
        const {row:saved}=await call({action:'review',id:row.id,revision:row.revision,stage:value('stage'),review:data(),form:edit?.read()});
        rows[rows.indexOf(row)]=saved;
        const next=renderRow(saved);next.open=true;
        const review=$('.review',next);if(review)review.open=reviewOpen;
        el.replaceWith(next);stats();dirty=false;
        return 'Saved '+code+'. No emails or invoices sent.';
      });
    };
    return el;
  }
  function render(){
    stats();links();$('#rows').replaceChildren(...rows.filter(r=>r.stage!=='Cancelled').map(renderRow));
    const archived=rows.filter(r=>r.stage==='Cancelled');
    if(archived.length){const archive=document.createElement('details');archive.className='archive';const heading=document.createElement('summary');heading.textContent='Archived registrations ('+archived.length+')';archive.append(heading,...archived.map(renderRow));$('#rows').append(archive);}
    if(!rows.length)$('#rows').innerHTML='<div class="card">No requests yet. Copy your invitation link to get started.</div>';
    $('#panel').hidden=false;
  }
  async function load(){
    const d=await call({action:'list'});catalog=d;rows=d.rows;config=d.config;grants=d.grants;
    render();$('#ticketLimit').value=config.ticket_limit;$('#guestLimit').value=config.guest_limit;dirty=false;
  }
  for(const [button,field] of [['copyTicketCode','ticketCode'],['copyRoomCode','roomCode']])$('#'+button).onclick=()=>run(async()=>{
    const code=$('#'+field);
    try{await navigator.clipboard.writeText(code.value);return 'Invitation code copied.';}
    catch{code.select();return 'Copy the selected invitation code.';}
  });
  $('#capacityForm').onsubmit=e=>{e.preventDefault();run(async()=>{config=(await call({action:'capacity',ticket_limit:Number($('#ticketLimit').value),guest_limit:Number($('#guestLimit').value)})).config;stats();return 'Capacity saved.';});};
  $('#refresh').onclick=()=>{if(!dirty||confirm('Discard unsaved edits and reload?'))run(load);};
  $('#copy').onclick=()=>run(async()=>{try{await navigator.clipboard.writeText($('#link').value);return 'Private link copied.';}catch{$('#link').select();return 'Select Copy to copy the highlighted link.';}});
  for(const action of ['rotate','toggle'])$('#'+action).onclick=()=>{
    if(action==='rotate'&&!confirm('Disable all previous invitation links and issue a new one?'))return;
    run(async()=>{config=(await call({action,active:!config.active})).config;links();return 'Invitation settings saved.';});
  };
  $('#cancel').onclick=()=>{$('#manual').hidden=true;$('#entry').replaceChildren();$('#add').hidden=false;};
  $('#add').onclick=()=>{
    const edit=mount($('#entry'));$('#manual').hidden=false;$('#add').hidden=true;
    $('#manual').onsubmit=e=>{
      e.preventDefault();
      run(async()=>{
        const {row}=await call({action:'add',form:edit.read()});
        if(!rows.length)$('#rows').replaceChildren();
        rows.unshift(row);$('#rows').prepend(renderRow(row));stats();$('#cancel').click();return 'Group added without sending email.';
      });
    };
  };
  await run(load);
})();
