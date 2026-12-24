(async function(){
  window.CMCBuilderUI?.initShell({ shellId:'courseBuilderShell', toggleId:'courseBuilderSidebarToggle', storageKey:'cmcCourseBuilderSidebarCollapsed' });
  const session = await dcAuth.getCurrentSession().catch(() => null);
  if (!session?.user) { window.location.href = 'login.html'; return; }
  // A builder tab can stay open beyond the lifetime of its initial access token.
  let refreshing;
  function sessionError() {
    const error = new Error('Sign in again with the same account in a new tab, then return here and retry. Keep this tab open.');
    error.statusCode = 401;
    return error;
  }

  async function builderRequest(url, options = {}) {
    const send = current => {
      if (!current?.access_token || current.user?.id !== session.user.id) throw sessionError();
      return fetch(url, {...options, headers:{...options.headers, Authorization:'Bearer ' + current.access_token}});
    };
    const initial = await dcAuth.getCurrentSession();
    const response = await send(initial);
    if (response.status !== 401) return response;

    // Another tab may have renewed the session while this request was in flight.
    let current = await dcAuth.getCurrentSession();
    if (!current || current.user?.id !== session.user.id) throw sessionError();
    if (current.access_token === initial.access_token) {
      if (!refreshing) {
        refreshing = dcAuth.getSupabaseClient().then(client => client.auth.refreshSession())
          .finally(() => { refreshing = null; });
      }
      const result = await refreshing.catch(() => null);
      current = result?.data?.session;
    }
    const retry = await send(current);
    if (retry.status === 401) throw sessionError();
    return retry;
  }
  const params = new URLSearchParams(window.location.search);
  let courseId = params.get('id') || '';
  // Independently load the course and check the current administrator role.
  // The server authorizes the fetch; the editor stays blocked until the role
  // is verified, and rejects are captured while that check is in flight.
  const profilePromise = dcAuth.getProfile(session.user.id).catch(() => null);
  const initialCoursePromise = courseId ? (async () => {
    try {
      const response = await builderRequest(`/.netlify/functions/course-admin?id=${encodeURIComponent(courseId)}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'Could not load course.');
      return { data };
    } catch (error) { return { error }; }
  })() : null;
  const profile = await profilePromise;
  if (profile?.account_role !== 'cmc_admin') {
    window.location.replace(profile?.account_role === 'regional_leader' ? 'leader.html' : 'dashboard.html');
    return;
  }
  dcAuth.renderRoleNavigation(profile, 'courses');
  let currentCourse = null;
  const draftCourseId = window.crypto.randomUUID();
  let lastSavedPayload = null;
  let saveBlocked = false;
  let queuedStatus = null;
  let retryStatus = 'draft';
  let autosaveTimer = 0;
  let saveInFlight = false;
  let autosaveQueued = false;
  let isHydrating = true;
  let lastSavedSignature = '';
  document.getElementById('addModuleBtn').addEventListener('click', () => {
    addModule({}, { scroll:true });
    queueAutosave();
  });
  document.getElementById('collapseAllBtn').addEventListener('click', toggleAllModules);
  document.getElementById('courseDetailsToggle').addEventListener('click', toggleCourseDetails);
  const publishBtn = document.getElementById('publishBtn');
  const publishLabel = publishBtn.textContent;
  let feedbackTimer;
  function resetPublishFeedback() {
    clearTimeout(feedbackTimer);
    feedbackTimer = null;
    publishBtn.textContent = publishLabel;
  }
  function confirmPublished() {
    resetPublishFeedback();
    publishBtn.textContent = '✓ Published';
    feedbackTimer = setTimeout(resetPublishFeedback, 4000);
  }
  publishBtn.addEventListener('click', () => save('published'));
  document.getElementById('retrySaveBtn').addEventListener('click', () => {
    document.getElementById('retrySaveBtn').classList.add('hidden');
    save(retryStatus);
  });
  document.getElementById('reloadCourseBtn').addEventListener('click', () => {
    if (window.confirm('Reload the latest saved course? Unsaved edits in this tab will be lost. Copy important text before continuing.')) {
      window.location.reload();
    }
  });
  document.getElementById('courseTitle').addEventListener('input', suggestSlug);
  document.getElementById('courseAccess').addEventListener('change', updateAccessHelp);
  document.getElementById('courseBuilderForm').addEventListener('input', handleBuilderChange);
  document.getElementById('courseBuilderForm').addEventListener('change', handleBuilderChange);

  if (courseId) await loadCourse(initialCoursePromise);
  else addModule({ title:'', description:'', lessons:[{}] });
  isHydrating = false;
  updateCourseDetailsSummary();
  refreshBuilderSidebar();
  // The placeholder module shown for a truly empty existing course has not
  // been stored. Keep the server snapshot empty so the first edit inserts it.
  lastSavedPayload = currentCourse ? buildPayload(currentCourse.status) : null;
  if (lastSavedPayload && !(currentCourse.modules || []).length) {
    lastSavedPayload.modules = [];
  }
  lastSavedSignature = lastSavedPayload ? JSON.stringify(lastSavedPayload) : '';
  if (!saveBlocked) setAutosaveStatus(currentCourse ? 'All changes saved' : 'Autosave starts when you begin typing');

  async function loadCourse(request) {
    setMessage('Loading course…');
    try {
      const {data,error} = await request;
      if (error) throw error;
      currentCourse = data.course;
      if (currentCourse.save_revision === undefined || currentCourse.save_revision === null ||
          !Number.isSafeInteger(Number(currentCourse.save_revision))) {
        throw new Error('Safe Course Builder saving is not enabled yet. A database update is required.');
      }
      document.getElementById('builderTitle').textContent = 'Edit the course.';
      setValue('courseTitle', currentCourse.title);
      setValue('courseSubtitle', currentCourse.subtitle);
      setValue('courseSlug', currentCourse.slug);
      document.getElementById('courseSlug').dataset.generatedDraft = String(currentCourse.slug || '').startsWith('draft-') ? 'true' : '';
      setValue('courseDescription', currentCourse.description);
      setValue('courseStage', currentCourse.stage_key || 'discover');
      setValue('courseAccess', currentCourse.access_mode || 'assigned');
      setValue('courseNavigation', currentCourse.navigation_mode || 'open');
      setValue('courseMinutes', currentCourse.estimated_minutes || '');
      updateAccessHelp();
      document.getElementById('courseStatus').textContent = currentCourse.status === 'published' ? 'Published' : 'Draft';
      const preview = document.getElementById('previewCourseLink');
      preview.href = previewUrl(currentCourse.slug);
      preview.classList.remove('hidden');
      document.getElementById('moduleList').innerHTML = '';
      (currentCourse.modules || []).forEach((module, index) => addModule(module, { collapsed:index > 0 }));
      if (!currentCourse.modules?.length) addModule({lessons:[{}]});
      updateCourseDetailsSummary();
      refreshBuilderSidebar();
      setMessage('');
    } catch (error) {
      saveBlocked = true;
      setMessage(error.message, true);
      setAutosaveStatus('Course could not be loaded. Saving is paused.', true);
    }
  }

  function addModule(data = {}, options = {}) {
    const node = document.getElementById('moduleTemplate').content.firstElementChild.cloneNode(true);
    node.dataset.id = data.id || newUuid();
    node.querySelector('[data-module-title]').value = data.title || '';
    node.querySelector('[data-module-description]').value = data.description || '';
    node.querySelector('[data-toggle-module]').addEventListener('click', () => setCollapsed(node, !node.classList.contains('collapsed')));
    node.querySelector('[data-module-title]').addEventListener('input', () => updateModuleSummary(node));
    node.querySelector('[data-add-lesson]').addEventListener('click', () => {
      setCollapsed(node, false);
      addLesson(node, {}, { collapsed:false });
      queueAutosave();
    });
    node.querySelector('[data-remove-module]').addEventListener('click', () => {
      if (document.querySelectorAll('[data-module]').length === 1) return setMessage('A course needs at least one module.', true);
      node.remove();
      renumber();
      queueAutosave();
    });
    node.querySelectorAll('[data-move-module]').forEach(button => button.addEventListener('click', () => moveNode(node, button.dataset.moveModule)));
    document.getElementById('moduleList').append(node);
    (data.lessons || []).forEach((lesson, index) => addLesson(node, lesson, { collapsed:options.collapsed || index > 0 }));
    setCollapsed(node, Boolean(options.collapsed));
    renumber();
    if (options.scroll) {
      node.scrollIntoView({ behavior:'smooth', block:'center' });
      node.querySelector('[data-module-title]').focus();
    }
    return node;
  }

  function addLesson(moduleNode, data = {}, options = {}) {
    const node = document.getElementById('lessonTemplate').content.firstElementChild.cloneNode(true);
    node.dataset.id = data.id || newUuid();
    setNodeValue(node, '[data-lesson-title]', data.title);
    setNodeValue(node, '[data-lesson-summary]', data.summary);
    node._legacyType = data.lesson_type || 'article';
    node._savedStoredContent = data.content || '';
    try {
      node._initialFormats = CMCLessonContent.lessonFormats(data.content, data);
    } catch (_) {
      node._initialFormats = [node._legacyType];
    }
    node.querySelectorAll('[data-lesson-format]').forEach(checkbox => {
      checkbox.checked = node._initialFormats.includes(checkbox.value);
      checkbox.addEventListener('change', () => {
        if (!selectedLessonFormats(node).length) {
          checkbox.checked = true;
          return setMessage('Choose at least one lesson format.', true);
        }
        setMessage('');
        updateLessonSummary(node);
      });
    });
    initVideos(node, data);
    initForm(node, data);
    setNodeValue(node, '[data-lesson-image]', data.image_url);
    setNodeValue(node, '[data-lesson-image-alt]', data.image_alt);
    setNodeValue(node, '[data-lesson-resource]', data.resource_url);
    setNodeValue(node, '[data-lesson-resource-label]', data.resource_label);
    setNodeValue(node, '[data-lesson-reflection]', data.reflection_prompt);
    setNodeValue(node, '[data-lesson-minutes]', data.estimated_minutes || '');
    node.querySelector('[data-lesson-required]').checked = data.is_required !== false;
    node.querySelector('[data-lesson-response]').checked = data.response_required === true;
    node.querySelector('[data-toggle-lesson]').addEventListener('click', () => setCollapsed(node, !node.classList.contains('collapsed')));
    node.querySelector('[data-lesson-title]').addEventListener('input', () => updateLessonSummary(node));
    node.querySelector('[data-lesson-minutes]').addEventListener('input', () => updateLessonSummary(node));
    node.querySelector('[data-lesson-required]').addEventListener('change', () => updateLessonSummary(node));
    node.querySelector('[data-lesson-response]').addEventListener('change', () => updateLessonSummary(node));
    node.querySelector('[data-remove-lesson]').addEventListener('click', () => {
      node.remove();
      renumber();
      queueAutosave();
    });
    node.querySelectorAll('[data-move-lesson]').forEach(button => button.addEventListener('click', () => moveNode(node, button.dataset.moveLesson)));
    moduleNode.querySelector('[data-lesson-list]').append(node);
    setCollapsed(node, Boolean(options.collapsed));
    renumber();
    if (!options.collapsed && !data.id) node.querySelector('[data-lesson-title]').focus();
  }


  function nextStepQuestions() {
    return [
      {type:'multiple', required:true, prompt:'Which opportunities interest you?', options:[
        'Explore a calling to plant a church','Help my church become a multiplying church',
        'Join a church-planting team','Start a new ministry','Make disciples and develop leaders',
        'Coach or mentor church planters','Support church planting through prayer, giving, or practical help',
        'Learn more about church multiplication','I’m still discerning where I fit']},
      {type:'single', required:true, prompt:'Where are you in this journey?', options:[
        'Curious — I’d like to learn more','Exploring — I’m considering how to participate',
        'Discerning — I’m praying about a specific opportunity','Preparing — I’m ready to take a step',
        'Already involved — I’d welcome further development or support']},
      {type:'text', required:false, prompt:'What do you sense God may be inviting you to do?', options:[]},
      {type:'multiple', required:false, prompt:'How could the Church Multiplication Collective help you?', options:[
        'A conversation with a CMC leader','Help discerning a calling to plant a church',
        'Explore my ministry readiness','Resources and training','A consultation for my church',
        'Connections with planters or planting teams','Ways to support church multiplication']},
      {type:'single', required:true, prompt:'May a CMC leader contact you about your responses?',
        options:['Yes, I would welcome a conversation','No, not at this time']}
    ];
  }

  function readQuestions(node) {
    if (!node.querySelector('[data-lesson-format][value="form"]').checked) return [];
    return CMCLessonContent.validateQuestions([...node.querySelector('[data-questions]').children].map(row => ({
      type:row.querySelector('select').value,
      prompt:row.querySelector('[data-prompt]').value,
      required:row.querySelector('[type=checkbox]').checked,
      options:row.querySelector('textarea').value.split('\n').map(s => s.trim()).filter(Boolean)
    })));
  }

  function initForm(node, data) {
    const toggle = node.querySelector('[data-lesson-format][value="form"]');
    const panel = node.querySelector('[data-form-editor]');
    const list = panel.querySelector('[data-questions]');
    const results = panel.querySelector('[data-submissions]');
    const view = panel.querySelector('[data-form-results]');
    function number() {
      [...list.children].forEach((row,i) => {
        row.querySelector('[data-number]').textContent = 'Question ' + (i+1);
        const [up,down,remove] = row.querySelectorAll('button');
        up.disabled = i === 0;
        down.disabled = i === list.children.length-1;
        [up,down,remove].forEach((b,n) => b.setAttribute('aria-label',
          ['Move question up','Move question down','Remove question'][n] + ' ' + (i+1)));
      });
    }
    function add(q = {}) {
      const row = document.createElement('div');
      row.style.cssText = 'display:grid;gap:10px;margin:18px 0;padding-top:14px;border-top:1px solid #dae1df';
      row.innerHTML = `<label><span data-number></span><input data-prompt maxlength="300" placeholder="Enter a question"></label>
        <label><span>Answer type</span><select>
          <option value="single">Select one</option><option value="multiple">Select all that apply</option>
          <option value="text">Written answer</option></select></label>
        <label data-options><span>Choices · one per line</span><textarea rows="4"></textarea></label>
        <label class="cmcRequiredToggle"><input type="checkbox">Answer required</label>
        <div class="cmcReorderActions"><button type="button">↑</button><button type="button">↓</button>
        <button type="button">Remove question</button></div>`;
      const select = row.querySelector('select');
      const prompt = row.querySelector('[data-prompt]');
      prompt.value = q.prompt || '';
      select.value = q.type || 'single';
      select.onchange = () => row.querySelector('[data-options]').classList.toggle('hidden', select.value === 'text');
      select.onchange();
      row.querySelector('textarea').value = (q.options || []).join('\n');
      row.querySelector('[type=checkbox]').checked = !!q.required;
      const [up,down,remove] = row.querySelectorAll('button');
      function changed() { number(); queueAutosave(); }
      up.onclick = () => { list.insertBefore(row,row.previousElementSibling); changed(); };
      down.onclick = () => { list.insertBefore(row.nextElementSibling,row); changed(); };
      remove.onclick = () => {
        if (prompt.value && !confirm('Remove this question from the form?')) return;
        row.remove();
        changed();
      };
      list.append(row);
      number();
      return prompt;
    }
    CMCLessonContent.questions(data.content).forEach(add);
    function sync() {
      panel.classList.toggle('hidden',!toggle.checked);
      panel.disabled = !toggle.checked;
      if (toggle.checked && !list.children.length) add();
    }
    sync();
    toggle.addEventListener('change', () => {
      if (!toggle.checked && [...list.querySelectorAll('[data-prompt],textarea')].some(el => el.value) &&
          !confirm('Remove the form from this lesson? Existing responses will be kept.')) toggle.checked = true;
      sync();
      updateLessonSummary(node);
    });
    panel.querySelector('[data-new-question]').onclick = () => {
      if (list.children.length >= 20) return setMessage('A form can have up to 20 questions.',true);
      add().focus();
    };
    panel.querySelector('[data-form-template]').onclick = () => {
      if ([...list.querySelectorAll('input,textarea')].some(el => el.type !== 'checkbox' && el.value) &&
          !confirm('Replace these questions with the five Your Next Step questions?')) return;
      list.replaceChildren();
      nextStepQuestions().forEach(add);
      queueAutosave();
    };
    view.onclick = async () => {
      if (view.dataset.open) {
        results.replaceChildren();
        delete view.dataset.open;
        view.textContent = 'View responses';
        return;
      }
      view.disabled = true;
      try {
        const response = await builderRequest('/.netlify/functions/course-admin?responses=' + encodeURIComponent(node.dataset.id));
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.error || 'Unable to load responses.');
        results.textContent = result.responses.length ? 'Latest responses (up to 100)' : 'No responses yet.';
        for (const item of result.responses) {
          const details = document.createElement('details');
          const heading = document.createElement('summary');
          heading.textContent = [item.name,item.email,new Date(item.updated_at).toLocaleString()].filter(Boolean).join(' · ');
          const answer = document.createElement('div');
          answer.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;padding:12px';
          const saved = CMCLessonContent.readResponse(item.response_text);
          answer.textContent = saved.responses.map(r => r.prompt + '\n' + (r.values.join(', ') || 'Skipped'))
            .concat(saved.reflection).join('\n\n');
          details.append(heading,answer);
          results.append(details);
        }
        view.dataset.open = 'true';
        view.textContent = 'Hide responses';
      } catch (error) { results.textContent = error.message; }
      finally { view.disabled = false; }
    };
  }

  function readParts(node) {
    return [...node.querySelector('[data-video-list]').children].map(row => ({
      url:row.querySelector('[data-lesson-video]').value.trim(),
      body:getLessonContent(row)
    }));
  }

  function initVideos(node, data) {
    const list = node.querySelector('[data-video-list]');
    const format = node.querySelector('[data-lesson-format][value="video"]');
    function numberParts() {
      [...list.children].forEach((row, i) => {
        const part = 'Part ' + (i + 1);
        row.querySelector('span').textContent = part + ' · Video link (optional)';
        row.querySelector('.cmcRichLabel').textContent = 'Written content for ' + part;
        (row._quill?.root || row.querySelector('[data-lesson-content]')).setAttribute('aria-label', 'Written content for ' + part);
        const [up, down, remove] = row.querySelectorAll('button');
        up.disabled = i === 0;
        down.disabled = i === list.children.length - 1;
        up.setAttribute('aria-label', 'Move ' + part + ' up');
        down.setAttribute('aria-label', 'Move ' + part + ' down');
        remove.textContent = list.children.length === 1 ? 'Clear video' : 'Remove part';
        remove.setAttribute('aria-label', list.children.length === 1 ? 'Clear video' : 'Remove ' + part);
      });
    }
    function addPart({url, body}) {
      const row = document.createElement('div');
      row.style.cssText = 'min-width:0;margin-bottom:20px';
      row.innerHTML = '<div style="display:flex;align-items:end;gap:8px;flex-wrap:wrap;margin-bottom:10px">' +
        '<label style="flex:1 1 240px;min-width:0"><span></span><input data-lesson-video type="url" maxlength="2000" pattern="https://.+" placeholder="YouTube or Vimeo link"></label>' +
        '<div class="cmcReorderActions"><button type="button">↑</button><button type="button">↓</button><button type="button">Remove part</button></div></div>' +
        '<div class="cmcRichField"><span class="cmcRichLabel"></span><div data-lesson-content class="cmcRichEditor"></div></div>';
      const input = row.querySelector('input');
      input.value = url;
      input.addEventListener('input', () => {
        if (input.value && !format.checked) {
          format.checked = true;
          updateLessonSummary(node);
        }
      });
      const [up, down, remove] = row.querySelectorAll('button');
      function changed() {
        numberParts();
        input.focus();
        queueAutosave();
      }
      up.onclick = () => { list.insertBefore(row, row.previousElementSibling); changed(); };
      down.onclick = () => { list.insertBefore(row.nextElementSibling, row); changed(); };
      remove.onclick = () => {
        const neighbor = row.nextElementSibling || row.previousElementSibling;
        if (neighbor && (input.value || getLessonContent(row)) &&
            !window.confirm('Remove this part, including its video link and written content?')) return;
        if (neighbor) row.remove();
        else input.value = '';
        numberParts();
        (neighbor || row).querySelector('input').focus();
        queueAutosave();
      };
      list.append(row);
      initLessonEditor(row, body);
      return input;
    }
    CMCLessonContent.lessonParts(data).forEach(addPart);
    numberParts();
    node.querySelector('[data-add-video]').onclick = () => {
      const input = addPart({url:'',body:''});
      numberParts();
      input.focus();
    };
  }

  function initLessonEditor(node, savedContent) {
    const element = node.querySelector('[data-lesson-content]');
    node._savedContent = savedContent;
    node._richDirty = false;
    if (typeof Quill !== 'function' || !window.CMCLessonContent) {
      const fallback = document.createElement('textarea');
      fallback.rows = 10;
      fallback.value = savedContent;
      fallback.className = 'cmcRichFallback';
      element.replaceWith(fallback);
      fallback.setAttribute('data-lesson-content', '');
      fallback.addEventListener('input', queueAutosave);
      return;
    }
    const quill = new Quill(element, {
      theme:'snow',
      placeholder:'Start writing or paste your formatted lesson here…',
      modules:{
        toolbar:[
          [{header:[false,2,3,4]}],
          ['bold','italic','underline'],
          [{list:'ordered'},{list:'bullet'}],
          ['blockquote','link','image'],
          ['clean']
        ],
        history:{delay:700,maxStack:100,userOnly:true}
      },
      formats:['header','bold','italic','underline','list','blockquote','link','image','indent']
    });
    node._quill = quill;
    configureLessonImageUpload(quill, node);
    if (savedContent) {
      try {
        if (CMCLessonContent.isRichText(savedContent)) quill.setContents(CMCLessonContent.readDelta(savedContent), 'silent');
        else quill.clipboard.dangerouslyPasteHTML(CMCLessonContent.renderMarkdown(savedContent), 'silent');
      } catch (error) {
        quill.setText('This lesson could not be loaded. Please contact an administrator.', 'silent');
      }
    }
    quill.on('text-change', function (_delta, _old, source) {
      if (source === 'silent') return;
      node._richDirty = true;
      queueAutosave();
    });
  }

  function configureLessonImageUpload(quill, node) {
    const Delta = Quill.import('delta');
    const types = ['image/png', 'image/jpeg', 'image/webp', 'image/avif'];
    const maxBytes = 4 * 1024 * 1024;
    const status = document.createElement('p');
    status.className = 'cmcAdminMessage';
    status.setAttribute('role', 'status');
    quill.container.after(status);
    const announce = (message, error = false) => {
      status.textContent = message;
      status.classList.toggle('error', error);
    };
    let uploading = false;

    function validImageUrl(url) {
      try {
        CMCLessonContent.serializeDelta([{insert:{image:url}}]);
        return typeof url === 'string' && url.length > 0;
      } catch (_) { return false; }
    }

    // HTML copied from another editor can carry an embedded data image but no
    // actual image file. Keep the surrounding content saveable in that case.
    quill.clipboard.addMatcher('IMG', (image, delta) => {
      if (validImageUrl(image.getAttribute('src'))) return delta;
      announce('An embedded image was skipped. Use the image button to upload the file.', true);
      return new Delta();
    });

    async function upload(file, initialIndex) {
      if (!file || !node.isConnected) return;
      if (uploading) {
        announce('Wait for the current image upload to finish.', true);
        return;
      }
      if (!types.includes(file.type) || !file.size || file.size > maxBytes) {
        announce('Choose a nonempty JPG, PNG, WebP, or AVIF image no larger than 4 MB.', true);
        return;
      }
      if (!window.confirm('This image will be accessible to anyone with its link, even before the course is published. Upload it?')) return;
      uploading = true;
      let index = initialIndex;
      const trackPosition = delta => { index = delta.transformPosition(index, true); };
      quill.on('text-change', trackPosition);
      announce('Uploading image…');
      try {
        const encoded = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reader.onabort = () => reject(new Error('The image file could not be read.'));
          reader.readAsDataURL(file);
        });
        if (!node.isConnected) return;
        const response = await builderRequest('/.netlify/functions/site-media-upload', {
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({content_type:file.type, data:encoded})
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) throw new Error(result.error || 'The image could not be uploaded. Try again.');
        if (!/^https:\/\//i.test(result.url) || !validImageUrl(result.url)) throw new Error('The image service did not return a usable link.');
        if (!node.isConnected) return;
        quill.off('text-change', trackPosition);
        quill.insertEmbed(Math.max(0, Math.min(index, quill.getLength() - 1)), 'image', result.url, 'user');
        announce('Image uploaded.');
      } catch (error) {
        if (error.statusCode === 401) document.getElementById('builderSignIn').classList.remove('hidden');
        if (node.isConnected) announce(error.message || 'The image could not be uploaded.', true);
      } finally {
        quill.off('text-change', trackPosition);
        uploading = false;
      }
    }

    function insertionIndex() {
      return quill.getSelection()?.index ?? Math.max(0, quill.getLength() - 1);
    }

    quill.getModule('toolbar').addHandler('image', () => {
      const index = insertionIndex();
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = types.join(',');
      input.addEventListener('change', () => upload(input.files[0], index), {once:true});
      input.click();
    });
    quill.root.addEventListener('paste', event => {
      const files = [...(event.clipboardData?.files || [])].filter(file => file.type.startsWith('image/'));
      // Let Quill retain the text when an HTML selection contains both text and images.
      if (!files.length || event.clipboardData.getData('text/plain').trim()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (files.length !== 1) {
        announce('Paste one image at a time.', true);
        return;
      }
      upload(files[0], insertionIndex());
    }, true);

    // Do not let Quill's default drag-and-drop uploader create data URLs.
    quill.getModule('uploader').options.handler = (range, files) => {
      if (files.length !== 1) {
        announce('Add one image at a time.', true);
        return;
      }
      upload(files[0], range.index);
    };
  }

  function getLessonContent(node) {
    if (node._quill) {
      if (!node._richDirty) return node._savedContent;
      return CMCLessonContent.serializeDelta(node._quill.getContents().ops);
    }
    return node.querySelector('[data-lesson-content]').value;
  }

  function selectedLessonFormats(node) {
    return [...node.querySelectorAll('[data-lesson-format]:checked')].map(checkbox => checkbox.value);
  }

  function sameFormats(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
  }

  function getStoredLessonContent(node, parts) {
    const body = parts[parts.length - 1].body;
    const formats = selectedLessonFormats(node);
    const saved = CMCLessonContent.lessonParts({content:node._savedStoredContent});
    const questions = readQuestions(node);
    const unchanged = JSON.stringify(questions) === JSON.stringify(CMCLessonContent.questions(node._savedStoredContent))
      && saved.length === parts.length && saved.every((part, i) =>
      part.body === parts[i].body && (!i || part.url === parts[i].url));
    if (unchanged && sameFormats(formats, node._initialFormats)) return node._savedStoredContent;
    if (questions.length || parts.length > 1 || CMCLessonContent.isLessonEnvelope(node._savedStoredContent)
        || !sameFormats(formats, node._initialFormats)) {
      return CMCLessonContent.serializeLesson(formats, body,
        parts.slice(1).map(part => part.url), parts.slice(0, -1).map(part => part.body), questions);
    }
    return body;
  }

  function legacyLessonType(node) {
    const formats = selectedLessonFormats(node);
    if (formats.includes(node._legacyType)) return node._legacyType;
    return formats.find(format => format !== 'image' && format !== 'form') || 'article';
  }

  function saveEditorSnapshot(payload) {
    // A lesson can move while a save is in flight. Match stable IDs rather
    // than indexes to avoid falsely marking a different lesson as saved.
    const savedById = new Map((payload.modules || [])
      .flatMap(module => module.lessons || [])
      .map(lesson => [lesson.id, lesson]));
    document.querySelectorAll('[data-lesson]').forEach(node => {
      const saved = savedById.get(node.dataset.id);
      if (!saved) return;
      const parts = readParts(node);
      if (parts[0].url !== saved.video_url || getStoredLessonContent(node, parts) !== saved.content) return;
      node._savedStoredContent = saved.content;
      [...node.querySelector('[data-video-list]').children].forEach((row, i) => {
        row._savedContent = parts[i].body;
        row._richDirty = false;
      });
      node._initialFormats = selectedLessonFormats(node);
      node._legacyType = saved.lesson_type;
    });
  }

  function moveNode(node, direction) {
    const sibling = direction === 'up' ? node.previousElementSibling : node.nextElementSibling;
    if (!sibling) return;
    if (direction === 'up') node.parentElement.insertBefore(node, sibling);
    else node.parentElement.insertBefore(sibling, node);
    renumber();
    queueAutosave();
  }

  function renumber() {
    document.querySelectorAll('[data-module]').forEach((module, moduleIndex) => {
      module.querySelector('.cmcModuleHandle').textContent = `MODULE ${String(moduleIndex + 1).padStart(2,'0')}`;
      module.querySelectorAll('[data-lesson]').forEach((lesson, lessonIndex) => {
        lesson.querySelector('[data-lesson-number]').textContent = `Lesson ${moduleIndex + 1}.${lessonIndex + 1}`;
        updateLessonSummary(lesson);
      });
      updateModuleSummary(module);
    });
    updateCollapseAllButton();
    refreshBuilderSidebar();
  }

  function setCollapsed(node, collapsed) {
    node.classList.toggle('collapsed', collapsed);
    const toggle = node.matches('[data-module]')
      ? node.querySelector('[data-toggle-module]')
      : node.querySelector('[data-toggle-lesson]');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.querySelector('.cmcCollapseIcon').textContent = collapsed ? '+' : '−';
    updateCollapseAllButton();
  }

  function updateModuleSummary(module) {
    const title = module.querySelector('[data-module-title]').value.trim() || 'Untitled module';
    const lessonCount = module.querySelectorAll('[data-lesson]').length;
    module.querySelector('[data-module-summary]').textContent = title;
    module.querySelector('[data-module-meta]').textContent =
      lessonCount ? `${lessonCount} ${lessonCount === 1 ? 'lesson' : 'lessons'}` : 'No lessons yet';
  }

  function updateLessonSummary(lesson) {
    const title = lesson.querySelector('[data-lesson-title]').value.trim() || 'Untitled lesson';
    const names = {article:'Written', video:'Video', image:'Image', reflection:'Reflection', resource:'Resource', form:'Form'};
    const type = selectedLessonFormats(lesson).map(format => names[format]).join(' + ') || 'Written';
    const minutes = Number(lesson.querySelector('[data-lesson-minutes]').value || 0);
    const required = lesson.querySelector('[data-lesson-required]').checked;
    const response = lesson.querySelector('[data-lesson-response]').checked;
    lesson.querySelector('[data-lesson-summary-title]').textContent = title;
    lesson.querySelector('[data-lesson-meta]').textContent =
      `${type} · ${required ? 'Required' : 'Optional'} · ${minutes ? `${minutes} min` : 'No time set'}${response ? ' · Response' : ''}`;
  }

  function toggleAllModules() {
    const modules = [...document.querySelectorAll('[data-module]')];
    const shouldCollapse = modules.some(module => !module.classList.contains('collapsed'));
    modules.forEach(module => setCollapsed(module, shouldCollapse));
    updateCollapseAllButton();
  }

  function updateCollapseAllButton() {
    const modules = [...document.querySelectorAll('[data-module]')];
    const allCollapsed = modules.length && modules.every(module => module.classList.contains('collapsed'));
    document.getElementById('collapseAllBtn').textContent = allCollapsed ? 'Expand all' : 'Collapse all';
  }

  function toggleCourseDetails() {
    setCourseDetailsCollapsed(!document.getElementById('courseDetailsPanel').classList.contains('collapsed'));
  }

  function setCourseDetailsCollapsed(collapsed) {
    const panel = document.getElementById('courseDetailsPanel');
    panel.classList.toggle('collapsed', collapsed);
    const toggle = document.getElementById('courseDetailsToggle');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.querySelector('.cmcCollapseIcon').textContent = collapsed ? '+' : '−';
  }

  function updateCourseDetailsSummary() {
    const title = document.getElementById('courseTitle').value.trim() || 'Untitled course';
    const stage = selectedLabel('courseStage');
    const access = selectedLabel('courseAccess');
    const navigation = selectedLabel('courseNavigation');
    document.getElementById('courseDetailsSummary').textContent = title;
    document.getElementById('courseDetailsMeta').textContent =
      stage && access && navigation
        ? `${stage} · ${access} · ${navigation.split('·')[0].trim()}`
        : 'Choose a pathway stage, availability, and lesson order';
    refreshBuilderSidebar();
  }

  function selectedLabel(id) {
    const select = document.getElementById(id);
    return select.value ? select.options[select.selectedIndex]?.textContent.trim() : '';
  }

  function selectedNodeLabel(node, selector) {
    const select = node.querySelector(selector);
    return select?.options?.[select.selectedIndex]?.textContent.trim() || '';
  }

  function handleBuilderChange() {
    updateCourseDetailsSummary();
    refreshBuilderSidebar();
    queueAutosave();
  }

  function refreshBuilderSidebar() {
    const title = document.getElementById('courseTitle')?.value.trim() || currentCourse?.title || 'Untitled course';
    const description = document.getElementById('courseSubtitle')?.value.trim() || document.getElementById('courseDescription')?.value.trim() || 'Add course details and begin building the lesson outline.';
    const modules = [...document.querySelectorAll('[data-module]')];
    const lessons = [...document.querySelectorAll('[data-lesson]')];
    const minutes = lessons.reduce((total, lesson) => total + Number(lesson.querySelector('[data-lesson-minutes]')?.value || 0), 0);
    const stage = selectedLabel('courseStage') || 'No stage';
    setText('courseSidebarTitle', title);
    setText('courseSidebarDescription', description);
    setText('courseSidebarCount', `${lessons.length} ${lessons.length === 1 ? 'lesson' : 'lessons'}`);
    setText('courseSidebarMeta', `${modules.length} ${modules.length === 1 ? 'module' : 'modules'} · ${minutes ? `${minutes} min · ` : ''}${stage} · ${currentCourse?.status === 'published' ? 'Published' : 'Draft'}`);
    setText('courseBuilderRailStatus', `${lessons.length} ${lessons.length === 1 ? 'lesson' : 'lessons'}`);
    const outline = document.getElementById('courseBuilderOutline');
    if (!outline) return;
    outline.innerHTML = modules.map((module, index) => {
      const moduleTitle = module.querySelector('[data-module-title]')?.value.trim() || `Untitled module ${index + 1}`;
      const count = module.querySelectorAll('[data-lesson]').length;
      return `<button type="button" data-builder-module="${index}"><span>${String(index + 1).padStart(2, '0')}</span><strong>${escapeHtml(moduleTitle)}</strong><small>${count} ${count === 1 ? 'lesson' : 'lessons'}</small></button>`;
    }).join('') || '<p class="cmcBuilderOutlineEmpty">Add a module to begin.</p>';
    outline.querySelectorAll('[data-builder-module]').forEach(button => button.addEventListener('click', () => {
      const module = modules[Number(button.dataset.builderModule)];
      if (!module) return;
      setCollapsed(module, false);
      module.scrollIntoView({ behavior:'smooth', block:'start' });
    }));
  }

  function setText(id, value) { const node = document.getElementById(id); if (node) node.textContent = value; }
  function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#039;' }[character])); }

  function queueAutosave() {
    resetPublishFeedback();
    if (isHydrating || saveBlocked) return;
    clearTimeout(autosaveTimer);
    setAutosaveStatus('Changes waiting to save…');
    autosaveTimer = window.setTimeout(runAutosave, 1200);
  }

  async function runAutosave() {
    if (saveInFlight) {
      autosaveQueued = true;
      return;
    }
    const status = currentCourse?.status === 'published' ? 'published' : 'draft';
    let payload;
    try { payload = buildPayload(status); }
    catch (error) { setAutosaveStatus(error.message, true); return; }
    if (!hasStartedWriting()) {
      setAutosaveStatus('Autosave ready');
      return;
    }
    const signature = JSON.stringify(payload);
    if (signature === lastSavedSignature) {
      setAutosaveStatus('All changes saved');
      return;
    }
    await save(status, { automatic:true });
  }

  function hasStartedWriting() {
    if (document.getElementById('courseTitle').value.trim()) return true;
    return [...document.querySelectorAll('[data-module-title],[data-lesson-title]')]
      .some(input => input.value.trim());
  }

  function newUuid() { return window.crypto.randomUUID(); }

  function buildPayload(status) {
    const modules = [...document.querySelectorAll('[data-module]')].map(module => ({
      id:module.dataset.id || '',
      title:module.querySelector('[data-module-title]').value,
      description:module.querySelector('[data-module-description]').value,
      lessons:[...module.querySelectorAll('[data-lesson]')].map(lesson => {
        const parts = readParts(lesson);
        return {
          id:lesson.dataset.id || '',
          title:lesson.querySelector('[data-lesson-title]').value,
          summary:lesson.querySelector('[data-lesson-summary]').value,
          lesson_type:legacyLessonType(lesson),
          content:getStoredLessonContent(lesson, parts),
          video_url:parts[0].url,
          image_url:lesson.querySelector('[data-lesson-image]').value,
          image_alt:lesson.querySelector('[data-lesson-image-alt]').value,
          resource_url:lesson.querySelector('[data-lesson-resource]').value,
          resource_label:lesson.querySelector('[data-lesson-resource-label]').value,
          reflection_prompt:lesson.querySelector('[data-lesson-reflection]').value,
          response_required:lesson.querySelector('[data-lesson-response]').checked,
          estimated_minutes:Number(lesson.querySelector('[data-lesson-minutes]').value || 0),
          is_required:lesson.querySelector('[data-lesson-required]').checked
        };
      })
    }));
    return {
      id:currentCourse?.id || draftCourseId,
      published_at:currentCourse?.published_at || null,
      title:document.getElementById('courseTitle').value,
      subtitle:document.getElementById('courseSubtitle').value,
      slug:document.getElementById('courseSlug').value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'draft-' + draftCourseId.slice(0,12),
      description:document.getElementById('courseDescription').value,
      stage_key:document.getElementById('courseStage').value || 'discover',
      access_mode:document.getElementById('courseAccess').value || 'assigned',
      navigation_mode:document.getElementById('courseNavigation').value,
      estimated_minutes:Number(document.getElementById('courseMinutes').value || 0),
      status,
      modules
    };
  }

  async function save(status, options = {}) {
    resetPublishFeedback();
    if (saveBlocked) {
      setAutosaveStatus('Saving is paused to protect your edits. Please reload after copying any unsaved text.', true);
      return false;
    }
    const form = document.getElementById('courseBuilderForm');
    const requiresCompleteCourse = status === 'published' && !options.automatic;
    if (requiresCompleteCourse && !form.checkValidity()) {
      const invalidField = form.querySelector(':invalid');
      const invalidModule = invalidField?.closest('[data-module]');
      const invalidLesson = invalidField?.closest('[data-lesson]');
      if (invalidField?.closest('#courseDetailsPanel')) setCourseDetailsCollapsed(false);
      if (invalidModule) setCollapsed(invalidModule, false);
      if (invalidLesson) setCollapsed(invalidLesson, false);
      invalidField?.focus();
      form.reportValidity();
      return false;
    }
    if (saveInFlight) {
      if (options.automatic) autosaveQueued = true;
      else queuedStatus = status;
      return false;
    }
    let payload, patch;
    try {
      payload = buildPayload(status);
      patch = CMCCoursePatch.diff(lastSavedPayload, payload, currentCourse?.save_revision ?? 0);
    } catch (error) {
      setAutosaveStatus(error.message, true);
      return false;
    }
    if (!CMCCoursePatch.hasChanges(patch)) {
      if (requiresCompleteCourse && currentCourse?.status === 'published') {
        setMessage('Course is already published.');
        confirmPublished();
      }
      setAutosaveStatus('All changes saved');
      return true;
    }
    saveInFlight = true;
    setWorking(true);
    if (requiresCompleteCourse) publishBtn.textContent = 'Publishing…';
    if (options.automatic) setAutosaveStatus('Saving changes…');
    else setMessage(status === 'published' ? 'Publishing course…' : 'Saving draft…');

    try {
      const response = await builderRequest('/.netlify/functions/course-admin', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify(patch)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        const error = new Error(data.error || 'Could not save course.');
        error.statusCode = response.status;
        throw error;
      }
      const saved = data.course;
      if (!saved?.id || saved.save_revision === undefined || saved.save_revision === null ||
          !Number.isSafeInteger(Number(saved.save_revision))) {
        throw new Error('The server did not confirm a safe save.');
      }

      if (requiresCompleteCourse && saved.status !== 'published') {
        throw new Error('Publication was not confirmed. Please retry.');
      }

      // Only a successful database transaction advances the revision/snapshot.
      currentCourse = { ...(currentCourse || {}), ...saved };
      courseId = currentCourse.id;
      lastSavedPayload = payload;
      lastSavedSignature = JSON.stringify(payload);
      document.getElementById('retrySaveBtn').classList.add('hidden');
      document.getElementById('builderSignIn').classList.add('hidden');
      saveEditorSnapshot(payload);
      const slugElement = document.getElementById('courseSlug');
      if (!slugElement.value.trim() || slugElement.value.trim() === payload.slug) {
        slugElement.value = currentCourse.slug;
      }
      slugElement.dataset.generatedDraft =
        String(currentCourse.slug || '').startsWith('draft-') ? 'true' : '';
      history.replaceState(null, '', 'course-builder.html?id=' + encodeURIComponent(currentCourse.id));
      document.getElementById('courseStatus').textContent = currentCourse.status === 'published' ? 'Published' : 'Draft';
      document.getElementById('builderTitle').textContent = 'Edit the course.';
      const preview = document.getElementById('previewCourseLink');
      preview.href = previewUrl(currentCourse.slug);
      preview.classList.remove('hidden');
      if (!options.automatic) setMessage(status === 'published' ? 'Course published.' : 'Draft saved.');
      updateCourseDetailsSummary();

      if (JSON.stringify(buildPayload(currentCourse.status)) !== lastSavedSignature) autosaveQueued = true;
      if (requiresCompleteCourse && !autosaveQueued) confirmPublished();
      setAutosaveStatus(autosaveQueued ? 'More changes waiting to save…' : 'All changes saved');
      return true;
    } catch (error) {
      const conflict = error.statusCode === 409;
      const unready = error.statusCode === 503 || error.statusCode === 428;
      retryStatus = status;
      document.getElementById('builderSignIn').classList.toggle('hidden', error.statusCode !== 401);
      if (conflict || unready) {
        saveBlocked = true;
        clearTimeout(autosaveTimer);
        document.getElementById('retrySaveBtn').classList.add('hidden');
        if (conflict) {
          // A new course might have been committed but its HTTP response lost.
          // Keep the generated ID in the URL so reloading can retrieve it.
          if (!currentCourse) {
            history.replaceState(null, '', 'course-builder.html?id=' + encodeURIComponent(draftCourseId));
          }
          document.getElementById('reloadCourseBtn').classList.remove('hidden');
        }
      } else {
        document.getElementById('retrySaveBtn').classList.remove('hidden');
      }
      const message = error.message || 'Save failed. Your unsaved edits remain in this browser.';
      setAutosaveStatus(message, true);
      if (!options.automatic) setMessage(message, true);
      return false;
    } finally {
      saveInFlight = false;
      if (requiresCompleteCourse && !feedbackTimer) resetPublishFeedback();
      setWorking(false);
      if (!saveBlocked && queuedStatus) {
        const nextStatus = queuedStatus;
        queuedStatus = null;
        await save(nextStatus);
      } else if (!saveBlocked && autosaveQueued) {
        autosaveQueued = false;
        queueAutosave();
      }
    }
  }

  function suggestSlug() {
    const slugInput = document.getElementById('courseSlug');
    if ((courseId && slugInput.dataset.generatedDraft !== 'true') || slugInput.dataset.edited) return;
    slugInput.value = document.getElementById('courseTitle').value
      .toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,100);
  }
  function previewUrl(slug) {
    return `course.html?slug=${encodeURIComponent(slug)}&preview=1`;
  }
  document.getElementById('courseSlug').addEventListener('input', event => { event.currentTarget.dataset.edited = 'true'; });
  function updateAccessHelp() {
    const automatic = document.getElementById('courseAccess').value === 'automatic';
    document.getElementById('courseAccessHelp').textContent = automatic
      ? 'The course will appear automatically for every current and future participant once published.'
      : 'The course stays hidden until a regional or national leader assigns it to a participant.';
  }
  function setWorking(value){document.getElementById('publishBtn').disabled=value}
  function setMessage(value,error){const el=document.getElementById('builderMessage');el.textContent=value||'';el.classList.toggle('error',Boolean(error))}
  function setAutosaveStatus(value,error){const el=document.getElementById('autosaveStatus');el.textContent=value;el.classList.toggle('error',Boolean(error))}
  function setValue(id,value){document.getElementById(id).value=value||''}
  function setNodeValue(node,selector,value){node.querySelector(selector).value=value||''}
})();
