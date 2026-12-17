'use strict';
(async()=>{
  const invite=location.hash.slice(1);
  const gate=$('#gate');
  try{
    if(!/^[a-f0-9]{48}$/.test(invite)) throw Error('Please open the complete private link from Open Bible East.');
    await api({action:'open',invite});
  }catch(e){gate.textContent=e.message;return;}
  gate.hidden=true;$('#app').hidden=false;
  document.title='Exponential 2027 | Open Bible East';
  const form=$('#registration'), editor=mount($('#fields')), back=$('#back'), next=$('#next'), error=$('#error');
  const pages=[$('.contact'),$('.attendees'),$('#review')];
  let index=0, busy=false;
  function show(n,focus=true){
    index=n; error.textContent='';
    pages.forEach((page,i)=>{
      page.hidden=n!==i;
      all('input,select,textarea',page).forEach(el=>{if(el.name!=='billing') el.disabled=i!==n;});
      const step=all('#steps li')[i];
      step.classList.toggle('complete',i<n);
      if(i===n)step.setAttribute('aria-current','step');else step.removeAttribute('aria-current');
    });
    $('[name=billing]').disabled=n!==0||$('[name=payer]').value!=='Church';
    back.hidden=n===0;
    next.textContent=['Continue →','Review request →','Submit request'][n];
    if(n===2){$('#summary').innerHTML=describe(editor.read());$('#consent').checked=false;}
    if(focus){const h=$('h2',pages[n]);h.tabIndex=-1;h.focus({preventScroll:true});$('#steps').scrollIntoView({block:'start'});}
  }
  show(0,false);
  back.onclick=()=>show(index-1);
  form.onsubmit=async e=>{
    e.preventDefault();if(busy)return;
    const f=editor.read();
    if(index===0){
      if(f.phone.replace(/\D/g,'').length<7||!/^[+().\d\s-]+$/.test(f.phone)){error.textContent='Please check your phone number.';return;}
      editor.fillFirst();show(1);return;
    }
    if(index===1){
      if(new Set(f.people.map(p=>p.email.toLowerCase())).size!==f.people.length){error.textContent='Each attendee needs a different email address.';return;}
      if(f.children && f.people.every(p=>p.lodging==='Own lodging')){error.textContent='Please include an adult staying at the house.';return;}
      show(2);return;
    }
    busy=true;back.disabled=next.disabled=true;next.textContent='Submitting…';error.textContent='';
    try{
      const data=await api({action:'submit',invite,form:f});
      form.hidden=true;$('.intro').hidden=true;
      const done=$('#done');done.hidden=false;
      done.innerHTML='<h2>'+(data.stage==='Waitlisted'?'You’re on the waitlist':'Request received')+'</h2><strong>Reference '+esc(data.ref)+'</strong><p>Thank you! We’ll be in touch about availability and costs. No payment is due now.</p><p>'+(data.receipt?'We sent a receipt to '+esc(f.email)+'.':'Please save your reference. We couldn’t confirm email delivery.')+'</p>';
      done.focus();
    }catch(e){busy=false;back.disabled=next.disabled=false;next.textContent='Submit request';error.textContent=e.message;}
  };
})();
