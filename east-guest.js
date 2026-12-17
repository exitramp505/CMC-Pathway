'use strict';
(async()=>{
  const storage='obe27Checkout';
  let previous;
  try{previous=JSON.parse(sessionStorage.getItem(storage));}catch{}
  const params=new URLSearchParams(location.search),returned=params.get('paypal');
  const rawEntry=location.hash.slice(1)||previous?.entry||previous?.invite||'';
  // Old invitation links may include a code. Never import it into checkout.
  const invite=rawEntry.split('.')[0],entry=invite;
  if(location.hash&&rawEntry!==invite&&/^[a-f0-9]{48}$/.test(invite))history.replaceState(null,'',location.pathname+location.search+'#'+invite);
  const gate=$('#gate'),form=$('#registration'),review=$('#review'),error=$('#error'),formError=$('#form-error'),edit=$('#edit'),next=$('#next'),pay=$('#pay'),validation=$('#validation');
  const initial=location.origin+location.pathname;
  const post=(action,args={})=>api({invite,action,...args});
  const codeForm=$('#codeForm'),codeInput=$('#code'),codeStatus=$('#codeStatus'),applyCode=$('#applyCode'),removeCode=$('#removeCode');
  let packet,session,editor,busy=false,validationActive=false;
  const codeDraft=()=>codeInput.value.trim();
  const pendingCode=()=>!!packet&&codeDraft()!==packet.code;
  function lockCode(locked){
    codeInput.disabled=applyCode.disabled=removeCode.disabled=locked;
  }
  function syncCodeState(message='',invalid=false){
    const pending=pendingCode();
    codeStatus.textContent=message||(pending?'Apply your code or clear it before continuing.':packet?.code?'Code applied.':'');
    codeStatus.classList.toggle('field-error',invalid);
    if(invalid)codeInput.setAttribute('aria-invalid','true');else codeInput.removeAttribute('aria-invalid');
    removeCode.hidden=!codeDraft()&&!packet?.code;
    for(const id of ['pay','finish','waitlist'])$('#'+id).disabled=busy||!!session||pending;
  }
  codeInput.addEventListener('input',()=>syncCodeState());
  async function updateCode(){
    if(busy||session||!packet)return;
    const code=codeDraft();
    busy=true;lockCode(true);clearErrors();edit.disabled=true;
    syncCodeState('Checking code…');
    try{
      const quote=await post('quote',{form:packet.form,code});
      packet={form:packet.form,code,total:quote.total};codeInput.value=code;
      receipt(packet.form,quote);renderPayment();
      syncCodeState(code?'Code applied.':'Code removed.');
    }catch(e){
      syncCodeState(e.message||'Unable to apply this code. Check it and try again.',true);
    }finally{
      busy=false;edit.disabled=false;lockCode(false);
      for(const id of ['pay','finish','waitlist'])$('#'+id).disabled=pendingCode();
    }
  }
  codeForm.onsubmit=e=>{e.preventDefault();updateCode();};
  removeCode.onclick=()=>{if(!busy&&!session){codeInput.value='';updateCode();}};

  function clearErrors(){
    for(const box of [error,formError]){box.hidden=true;box.textContent='';}
  }
  function showError(e){
    const box=review.hidden?formError:error;
    box.textContent=e.message||String(e);box.hidden=false;
    if(box.textContent.includes('join the waitlist'))$('#waitlist').hidden=false;
    box.focus();
  }
  function storeSession(s){
    session=s;
    try{
      if(s)sessionStorage.setItem(storage,JSON.stringify({...s,invite,entry}));
      else sessionStorage.removeItem(storage);
      return true;
    }catch{return false;}
  }
  function done(data){
    storeSession(null);clearErrors();$('#start').hidden=review.hidden=true;
    const end=$('#done');end.hidden=false;
    end.innerHTML='<h2>'+(data.stage==='Waitlisted'?'You’re on the waitlist':'You’re registered with Open Bible East')+'</h2><strong>Reference '+esc(data.ref)+'</strong><p>'+
      (data.stage==='Waitlisted'?'No payment was taken. We’ll contact you if space opens up.':(data.paid?'Payment received · '+dollars(data.paid):'No payment is due.')+' We’ll follow up with your conference ticket details.')+
      '</p><p>'+(data.receipt?'We sent a confirmation to the first attendee.':'Please save your reference. We couldn’t confirm email delivery.')+'</p>';
    end.focus();
  }
  function line(label,cost,credit=false){return '<div class="fee'+(credit?' credit':'')+'"><span>'+esc(label)+'</span><b>'+(credit?'−':'')+dollars(cost)+'</b></div>';}
  function receipt(f,quote){
    $('#summary').innerHTML=f.people.map((p,i)=>{
      const l=quote.lines[i];
      return '<div class="line"><strong>'+esc(p.name)+'</strong><br><small>'+esc(p.email)+' · Airport ride — '+esc(p.ride)+'</small>'+
        line('Conference ticket',l.admission)+line(lodgingLabel(p,f.people),l.room)+
        (l.pre?line('Pre-conference · '+catalog.tracks.find(t=>t[0]===p.pre)[1],l.pre):'')+
        (l.credit?line('Open Bible East credit',l.credit,true):'')+'</div>';
    }).join('')+(f.children?line('Children staying at the house × '+f.children,0):'');
    $('#total').innerHTML='<span>Total due</span><strong>'+dollars(quote.total)+'</strong>';
  }
  function validate(focus=false){
    for(const control of all('[data-registration-invalid]',form)){
      control.removeAttribute('aria-invalid');control.removeAttribute('aria-describedby');delete control.dataset.registrationInvalid;
    }
    for(const message of all('.field-error',form))message.remove();
    const issues=editor.issues();
    validation.replaceChildren();validation.hidden=!issues.length;
    if(!issues.length)return true;
    const title=document.createElement('h3');
    title.textContent='Please check '+issues.length+' '+(issues.length===1?'field':'fields');
    validation.append(title);
    const list=document.createElement('ul');
    issues.forEach(({control,summary,message},i)=>{
      const id='field-error-'+i;
      control.dataset.registrationInvalid='true';control.setAttribute('aria-invalid','true');
      control.setAttribute('aria-describedby',id);
      const detail=document.createElement('small');detail.className='field-error';detail.id=id;detail.textContent=message;
      control.parentElement.append(detail);
      const item=document.createElement('li'),button=document.createElement('button');
      button.type='button';button.textContent=summary+': '+message;
      button.onclick=()=>control.focus();
      item.append(button);list.append(item);
    });
    validation.append(list);
    if(focus){validation.focus({preventScroll:true});validation.scrollIntoView({block:'start',behavior:'smooth'});}
    return false;
  }
  function clearOrRefreshValidation(){
    if(validationActive&&!$('#start').hidden)validate();
  }
  async function finish(action){
    if(busy||(['begin','waitlist'].includes(action)&&pendingCode()))return;
    busy=edit.disabled=true;lockCode(true);clearErrors();
    for(const id of ['finish','verify','waitlist','pay'])$('#'+id).disabled=true;
    try{
      if(action==='capture'||action==='status'){
        $('#paypal').hidden=true;$('#paynote').textContent='Checking payment…';
        const {id,order,key}=session;
        done(await post(action,{id,order,key}));
      }else done(await post(action,packet));
    }catch(e){
      if(session){
        $('#verify').hidden=false;$('#paynote').textContent='Payment reference '+session.id.slice(0,8).toUpperCase()+'. Please do not pay again.';
      }else edit.disabled=false;
      showError(e);
    }finally{
      for(const id of ['finish','verify','waitlist','pay'])$('#'+id).disabled=false;
      busy=false;lockCode(!!session);
      if(!session&&packet)syncCodeState();
    }
  }
  async function release(){
    if(session&&!session.approved){
      const {id,order,key}=session;
      await post('release',{id,order,key});storeSession(null);
    }
    if(!session)edit.disabled=false;
  }
  function renderPayment(){
    const note=$('#paynote');
    $('#paypal').hidden=true;$('#finish').hidden=true;$('#waitlist').hidden=true;$('#verify').hidden=true;
    if(!packet.total){
      note.textContent='Your invitation covers the full amount. Finish below to reserve your place.';
      $('#finish').hidden=false;return;
    }
    if(!catalog.client){note.textContent='Online payment is not open yet. Your total is shown for review. No space has been reserved.';return;}
    note.textContent=catalog.sandbox?'Test checkout only. No real payments.':'Pay securely through PayPal. OBE will coordinate your ticket and any workshop requests.';
    $('#paypal').hidden=false;pay.disabled=false;
  }
  pay.onclick=async()=>{
    if(busy||session||pendingCode())return;
    busy=edit.disabled=pay.disabled=true;lockCode(true);clearErrors();
    $('#paynote').textContent='Opening secure PayPal checkout…';
    try{
      // Check that this browser can preserve checkout credentials for the return from PayPal.
      sessionStorage.setItem(storage,'{}');sessionStorage.removeItem(storage);
      const created=await post('begin',{...packet,returnOrigin:location.origin});
      const approval=new URL(created.approval);
      const permitted=catalog.sandbox?['www.sandbox.paypal.com','sandbox.paypal.com']:['www.paypal.com','paypal.com'];
      if(approval.protocol!=='https:'||!permitted.includes(approval.hostname)||approval.searchParams.get('token')!==created.order)throw Error('PayPal checkout is unavailable.');
      if(!storeSession({...created,packet})){
        await release();
        throw Error('This browser cannot save the checkout. Open your invitation in a browser with session storage enabled.');
      }
      history.replaceState(null,'',initial);
      location.assign(approval.href);
    }catch(e){
      busy=false;pay.disabled=!!session;edit.disabled=!!session;lockCode(!!session);
      $('#paynote').textContent=session?'Your checkout is still pending. Contact George if you cannot continue.':'No payment has been taken. Please try again.';
      showError(e instanceof DOMException?Error('This browser cannot open checkout. Try opening your invitation in Safari or Chrome.'):e);
    }
  };
  edit.onclick=()=>{
    if(busy||session)return;
    $('#start').hidden=false;review.hidden=true;clearErrors();$('#fields').scrollIntoView();
  };
  form.onsubmit=async e=>{
    e.preventDefault();if(busy||session)return;
    clearErrors();validationActive=true;
    if(!validate(true))return;
    busy=next.disabled=true;
    try{
      packet={form:editor.read(),code:''};
      const quote=await post('quote',packet);packet.total=quote.total;
      $('#start').hidden=true;review.hidden=false;receipt(packet.form,quote);
      $('h2',review).focus();review.scrollIntoView();
      codeForm.hidden=false;renderPayment();
    }catch(e){showError(e);}
    finally{busy=next.disabled=false;if(!review.hidden)syncCodeState();}
  };
  $('#finish').onclick=()=>finish('begin');
  $('#waitlist').onclick=()=>finish('waitlist');
  $('#verify').onclick=()=>finish(session?.approved?'capture':'status');
  window.addEventListener('pageshow',e=>{if(e.persisted&&session&&!session.approved)location.reload();});
  if(returned&&!previous?.order){
    gate.textContent='We could not find your checkout in this browser. Please use the original invitation or contact George before trying to pay again.';return;
  }
  if(!/^[a-f0-9]{48}$/.test(invite)){gate.textContent='Open the full invitation link from Open Bible East.';return;}
  // Finish an approved return even if the registration window has since closed.
  if(previous?.order&&previous.invite===invite&&(previous.approved||returned==='approved')){
    if(returned==='approved'&&params.get('token')!==previous.order){
      gate.textContent='The PayPal return did not match your registration. Contact George before trying again.';return;
    }
    storeSession({...previous,approved:true});
    history.replaceState(null,'',initial);
    gate.hidden=true;$('#app').hidden=false;$('#start').hidden=true;review.hidden=false;edit.disabled=true;
    $('h2',review).textContent='Confirming your registration';
    $('#paypal').hidden=true;$('#total').innerHTML=previous.packet?.total!=null?'<span>Total due</span><strong>'+dollars(previous.packet.total)+'</strong>':'';
    await finish('capture');
    return;
  }
  try{
    if(previous?.order&&previous.invite===invite){
      session=previous;
      await release();
      history.replaceState(null,'',initial+'#'+entry);
    }
    catalog=await post('open');
  }catch(e){gate.textContent=e.message;return;}
  const {rates}=catalog;
  gate.hidden=true;$('#app').hidden=false;document.title='Exponential 2027 | Open Bible East';
  $('#rates').innerHTML=[[rates.admission,'Conference ticket'],[rates.shared,'Shared room per adult'],[rates.king,'King room for two']].map(([n,s])=>'<div><b>'+dollars(n)+'</b>'+s+'</div>').join('');
  // Restore only a previously entered code in a cancelled checkout, not a URL-supplied code.
  codeInput.value=previous?.invite===invite&&previous?.order?previous?.packet?.code||'':'';
  editor=mount($('#fields'),previous?.packet?.form);
  if(previous?.order)showError(Error('PayPal checkout was cancelled or closed. No charge was made. Review your details and try again when ready.'));
  for(const event of ['input','change','click'])form.addEventListener(event,e=>{
    if(event==='click'&&!e.target.closest('.add,.remove'))return;
    if(event==='input'||event==='change'||event==='click')queueMicrotask(clearOrRefreshValidation);
  });
})();
