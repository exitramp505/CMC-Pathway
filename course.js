(async function(){
  const user = await dcAuth.requireUser();
  if (!user) return;
  const profile = await dcAuth.getProfile(user.id).catch(() => null);
  dcAuth.renderRoleNavigation(profile, 'pathway');
  const sb = await dcAuth.getSupabaseClient();
  const session = await sb.auth.getSession();
  const token = session.data?.session?.access_token || '';
  const search = new URLSearchParams(window.location.search);
  const slug = search.get('slug') || 'discover';
  const previewMode = search.get('preview') === '1';
  const app = document.getElementById('courseApp');
  let course;
  let lessons = [];
  let currentIndex = 0;
  let canEditCourse = false;

  try {
    const response = await fetch(`/.netlify/functions/course-get?slug=${encodeURIComponent(slug)}`, {
      headers:{ Authorization:`Bearer ${token}` }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || 'Could not load course.');
    course = data.course;
    canEditCourse = Boolean(data.canEdit);
    lessons = course.modules.flatMap((module, moduleIndex) =>
      module.lessons.map((lesson, lessonIndex) => ({...lesson,module,moduleIndex,lessonIndex}))
    );
    if (!lessons.length) {
      if (data.canEdit && previewMode) {
        renderEmptyPreview();
        return;
      }
      throw new Error('This course does not contain any lessons yet.');
    }
    const firstIncomplete = lessons.findIndex(lesson => !lesson.completed);
    currentIndex = firstIncomplete >= 0 ? firstIncomplete : 0;
    renderShell();
    renderLesson();
  } catch (error) {
    app.innerHTML = `<section class="cmcCourseUnavailable"><p class="cmcEyebrow">COURSE</p><h1>Not available yet.</h1><p>${escapeHtml(error.message)}</p><a href="dashboard.html">Return to your pathway →</a></section>`;
  }

  function renderEmptyPreview() {
    document.title = `${course.title} Preview | CMC Pathway`;
    app.innerHTML = `
      <section class="cmcCourseUnavailable">
        <p class="cmcEyebrow">COURSE PREVIEW</p>
        <h1>${escapeHtml(course.title || 'Untitled course')}</h1>
        <p>This course does not have any lessons to preview yet.</p>
        <a href="course-builder.html?id=${encodeURIComponent(course.id)}">Return to the course builder →</a>
      </section>`;
  }

  function renderShell() {
    const complete = lessons.filter(item => item.completed).length;
    const percent = Math.round((complete / lessons.length) * 100);
    const guided = course.navigation_mode === 'guided';
    const navigationLabel = guided
      ? `Guided course · Lessons unlock in order${canEditCourse ? ' · Admin preview unlocked' : ''}`
      : 'Open course · Choose any lesson';
    document.title = `${course.title} | CMC Pathway`;
    app.innerHTML = `
      <aside class="cmcCourseSidebar">
        <div class="cmcCourseSidebarRail">
          <button id="courseSidebarToggle" class="cmcCourseSidebarToggle" type="button" aria-label="Collapse course navigation" aria-expanded="true" aria-controls="courseSidebarContent">
            ${sidebarToggleIcon(false)}
          </button>
          <div class="cmcCourseRailStatus" aria-label="${percent}% complete">
            <strong id="courseRailProgress">${percent}%</strong>
            <span>complete</span>
          </div>
        </div>
        <div id="courseSidebarContent" class="cmcCourseSidebarContent">
          <a class="cmcBackToPathway" href="dashboard.html">← My Pathway</a>
          <p class="cmcEyebrow">CMC COURSE</p>
          <h1>${escapeHtml(course.title)}</h1>
          <p>${escapeHtml(course.subtitle || course.description)}</p>
          <div class="cmcCourseProgress">
            <div><strong id="courseProgressText">${percent}%</strong><span>complete</span></div>
            <div><i id="courseProgressBar" style="width:${percent}%"></i></div>
          </div>
          <p class="cmcCourseMode">${escapeHtml(navigationLabel)}</p>
          <nav id="courseOutline" class="cmcCourseOutline">${outlineHtml()}</nav>
          ${canEditCourse ? `<a class="cmcEditCourseLink" href="course-builder.html?id=${encodeURIComponent(course.id)}"><span>ADMIN</span><strong>Edit course settings →</strong></a>` : ''}
        </div>
      </aside>
      <section class="cmcLessonWorkspace">
        <article id="lessonContent" class="cmcLessonContent"></article>
      </section>`;
    initializeSidebar();
    bindOutline();
  }

  function initializeSidebar() {
    const stored = window.localStorage.getItem('cmcCourseSidebarCollapsed');
    const smallScreen = window.matchMedia('(max-width:720px)').matches;
    setSidebarCollapsed(stored === null ? smallScreen : stored === 'true', false);
    document.getElementById('courseSidebarToggle').addEventListener('click', () => {
      setSidebarCollapsed(!app.classList.contains('sidebar-collapsed'));
    });
  }

  function setSidebarCollapsed(collapsed, remember = true) {
    app.classList.toggle('sidebar-collapsed', collapsed);
    const button = document.getElementById('courseSidebarToggle');
    if (!button) return;
    button.setAttribute('aria-expanded', String(!collapsed));
    const action = collapsed ? 'Show lesson outline' : 'Hide lesson outline';
    button.setAttribute('aria-label', action);
    button.setAttribute('title', action);
    button.innerHTML = `<span class="cmcSidebarToggleText">${collapsed ? 'Show outline' : 'Hide outline'}</span>${sidebarToggleIcon(collapsed)}`;
    if (remember) window.localStorage.setItem('cmcCourseSidebarCollapsed', String(collapsed));
  }

  function sidebarToggleIcon(collapsed) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="3.5" y="4" width="17" height="16" rx="3"></rect>
      <path d="M9 4v16"></path>
      <path d="${collapsed ? 'm13 9 3 3-3 3' : 'm16 9-3 3 3 3'}"></path>
    </svg>`;
  }

  function renderLesson() {
    const lesson = lessons[currentIndex];
    const formats = CMCLessonContent.lessonFormats(lesson.content, lesson);
    const image = imageHtml(lesson.image_url, lesson.image_alt);
    const resource = resourceHtml(lesson.resource_url, lesson.resource_label);
    const parts = CMCLessonContent.lessonParts(lesson).filter(part => part.url || part.body);
    if (!parts.length) parts.push({url:'', body:''});
    const sections = parts.map((part, i) => {
      const multiple = parts.length > 1;
      const label = `Part ${i + 1} of ${parts.length}`;
      const video = multiple ? videoHtml(part.url, '', label)
        : videoHtml(part.url, formats.includes('video') ? 'video' : '');
      const content = CMCLessonContent.render(part.body);
      const prose = content ? `<div class="cmcLessonProse">${content}</div>`
        : (!multiple && formats.includes('article') && canEditCourse ? '<div class="cmcLessonProse"><p>No written content has been added to this lesson.</p></div>' : '');
      const block = video + (i === parts.length - 1 ? image : '') + prose;
      return multiple ? `<h2 class="cmcEyebrow" style="margin:32px 0 12px">${label}</h2>${block}` : block;
    }).join('');
    const format = lessonTypeLabel(formats);
    const lessonElement = document.getElementById('lessonContent');
    lessonElement.innerHTML = `
      <header class="cmcLessonHeader">
        <div class="cmcLessonMeta">
          <span>${escapeHtml(lesson.module.title)} · ${escapeHtml(format)}</span>
          <span>Lesson ${lesson.moduleIndex + 1}.${lesson.lessonIndex + 1}${lesson.estimated_minutes ? ` · ${lesson.estimated_minutes} min` : ''}</span>
        </div>
        <h1 class="cmcLessonHeading" id="cmcCurrentLessonTitle">${escapeHtml(lesson.title)}</h1>
        ${lesson.summary ? `<div class="cmcLessonLead"><p class="cmcLessonSummary">${escapeHtml(lesson.summary)}</p></div>` : ''}
      </header>
      <div class="cmcLessonMain">
        ${sections}
        ${resource}
        ${reflectionHtml(lesson)}
        ${formHtml(lesson)}
        <footer class="cmcLessonFooter">
          <button id="previousLessonBtn" class="cmcSecondaryButton" type="button"${currentIndex === 0 ? ' disabled' : ''}>← Previous</button>
          <button id="completeLessonBtn" class="cmcPrimaryButton ${lesson.completed ? 'complete' : ''}" type="button">
            ${formats.includes('form') ? (previewMode && canEditCourse ? 'Test form' : lesson.completed ? 'Update response' : currentIndex === lessons.length - 1 ? 'Submit and complete course' : 'Submit and continue') : lesson.completed ? 'Completed ✓' : currentIndex === lessons.length - 1 ? 'Complete course' : 'Complete and continue'} 
          </button>
        </footer>
      </div>`;
    removeDuplicateLessonHeading(lessonElement.querySelector('.cmcLessonProse'), lesson.title);
    document.getElementById('previousLessonBtn').addEventListener('click', () => goTo(currentIndex - 1));
    document.getElementById('completeLessonBtn').addEventListener('click', completeCurrentLesson);
    updateOutlineSelection();
    window.scrollTo({top:0,behavior:'smooth'});
  }

  // Authors sometimes paste a heading identical to the lesson title. Hide only
  // that first duplicate in the participant view; never edit saved lesson text.
  function removeDuplicateLessonHeading(prose, title) {
    const heading = prose?.firstElementChild;
    if (!heading || !['H2','H3','H4'].includes(heading.tagName)) return;
    const normalize = value => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (normalize(heading.textContent) === normalize(title)) heading.remove();
  }

  async function completeCurrentLesson() {
    const lesson = lessons[currentIndex];
    const button = document.getElementById('completeLessonBtn');
    const items = CMCLessonContent.questions(lesson.content);
    const originalLabel = button.textContent;
    const submission = {};
    if (items.length) {
      const groups = [...document.querySelectorAll('#participantForm fieldset')];
      const answers = groups.map(group => [...group.querySelectorAll('textarea,input:checked')].map(field => field.value));
      const missing = items.findIndex((q,i) => q.required && !answers[i].some(v => v.trim()));
      const notice = document.getElementById('formMessage');
      if (missing >= 0) {
        notice.textContent = 'Please answer question ' + (missing+1) + '.';
        groups[missing].querySelector('textarea,input').focus();
        return;
      }
      submission.form_answers = answers;
      submission.form_questions = items;
    }
    if (!items.length && lesson.completed && currentIndex < lessons.length - 1) return goTo(currentIndex + 1);
    button.disabled = true;
    button.textContent = 'Saving…';
    try {
      const responseField = document.getElementById('lessonResponse');
      const responseText = responseField?.value.trim() || '';
      if (lesson.response_required && !responseText) {
        responseField.focus();
        document.getElementById('lessonResponseMessage').textContent = 'Add your reflection before completing this lesson.';
        button.disabled = false;
        button.textContent = originalLabel;
        return;
      }
      const savedResponse = items.length ? CMCLessonContent.formResponse(items,submission.form_answers,responseText) : responseText;
      if (items.length && previewMode && canEditCourse) {
        document.getElementById('formMessage').textContent = 'Form complete. Preview answers were not submitted.';
        button.disabled = false;
        button.textContent = originalLabel;
        return;
      }
      const current = (await sb.auth.getSession()).data?.session;
      if (!current?.access_token || current.user?.id !== user.id) throw new Error('Sign in again with the same account in another tab and retry.');
      const response = await fetch('/.netlify/functions/course-progress', {
        method:'POST',
        headers:{'Content-Type':'application/json', Authorization:`Bearer ${current.access_token}`},
        body:JSON.stringify({lesson_id:lesson.id,completed:true,response_text:responseText,...submission})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'Could not save progress.');
      lesson.completed = true;
      if (savedResponse) lesson.response_text = savedResponse;
      updateProgress(data.progress);
      refreshOutline();
      if (data.courseComplete) return showCompletion();
      if (currentIndex < lessons.length - 1) goTo(currentIndex + 1);
      else renderLesson();
    } catch (error) {
      button.disabled = false;
      button.textContent = 'Try again';
      window.alert(error.message);
    }
  }

  function showCompletion() {
    document.querySelector('.cmcLessonWorkspace').innerHTML = `
      <section class="cmcCourseComplete">
        <span>✓</span>
        <p class="cmcEyebrow">COURSE COMPLETE</p>
        <h2>You completed ${escapeHtml(course.title)}.</h2>
        <p>Your completion is now visible to your regional CMC leader. Return to your pathway to see what comes next.</p>
        <a class="cmcPrimaryButton" href="dashboard.html">Return to your pathway →</a>
      </section>`;
    updateProgress(100);
  }

  function outlineHtml() {
    return course.modules.map((module, moduleIndex) => `
      <section>
        <h2><span>${String(moduleIndex + 1).padStart(2,'0')}</span>${escapeHtml(module.title)}</h2>
        ${module.lessons.map(lesson => {
          const index = lessons.findIndex(item => item.id === lesson.id);
          const item = lessons[index];
          const locked = !canOpenLesson(index);
          const classes = [item?.completed ? 'complete' : '', locked ? 'locked' : ''].filter(Boolean).join(' ');
          return `<button type="button" data-lesson-index="${index}" class="${classes}"${locked ? ' disabled aria-label="Complete the previous lesson to unlock this lesson"' : ''}>
            <i>${item?.completed ? '✓' : locked ? '—' : index + 1}</i><span>${escapeHtml(lesson.title)}</span>
          </button>`;
        }).join('')}
      </section>`).join('');
  }
  function firstIncompleteIndex(){const index=lessons.findIndex(lesson=>!lesson.completed);return index<0?lessons.length-1:index}
  function canOpenLesson(index){
    if(canEditCourse||course.navigation_mode!=='guided')return true;
    return Boolean(lessons[index]?.completed)||index===firstIncompleteIndex();
  }
  function bindOutline(){document.querySelectorAll('[data-lesson-index]:not(:disabled)').forEach(button=>button.addEventListener('click',()=>goTo(Number(button.dataset.lessonIndex))))}
  function refreshOutline(){document.getElementById('courseOutline').innerHTML=outlineHtml();bindOutline();updateOutlineSelection()}
  function updateOutlineSelection(){document.querySelectorAll('[data-lesson-index]').forEach(button=>button.classList.toggle('active',Number(button.dataset.lessonIndex)===currentIndex))}
  function goTo(index){if(index<0||index>=lessons.length||!canOpenLesson(index))return;currentIndex=index;renderLesson()}
  function updateProgress(percent){
    document.getElementById('courseProgressText').textContent=`${percent}%`;
    document.getElementById('courseProgressBar').style.width=`${percent}%`;
    document.getElementById('courseRailProgress').textContent=`${percent}%`;
  }

  function videoHtml(url, lessonType, label = 'Lesson video') {
    if (!url) {
      return lessonType === 'video'
        ? `<div class="cmcVideoPlaceholder"><span aria-hidden="true">▶</span><div><strong>Video lesson</strong><p>The video for this lesson will be added here. The written material is available below.</p></div></div>`
        : '';
    }
    const youtube = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
    if (youtube) return `<div class="cmcVideoFrame"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtube[1])}" loading="lazy" title="${label}" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>`;
    const vimeo = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
    if (vimeo) return `<div class="cmcVideoFrame"><iframe src="https://player.vimeo.com/video/${encodeURIComponent(vimeo[1])}" loading="lazy" title="${label}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe></div>`;
    return `<a class="cmcVideoLink" href="${escapeAttribute(url)}" target="_blank" rel="noopener">Open lesson video ↗</a>`;
  }

  function imageHtml(url, alt) {
    if (!url) return '';
    return `<figure class="cmcLessonImage"><img src="${escapeAttribute(url)}" alt="${escapeAttribute(alt || '')}"></figure>`;
  }

  function resourceHtml(url, label) {
    if (!url) return '';
    return `<a class="cmcLessonResource" href="${escapeAttribute(url)}" target="_blank" rel="noopener">
      <span><small>COURSE RESOURCE</small><strong>${escapeHtml(label || 'Open resource')}</strong></span><b aria-hidden="true">↗</b>
    </a>`;
  }

  function formHtml(lesson) {
    const items = CMCLessonContent.questions(lesson.content);
    if (!items.length) return '';
    const existing = CMCLessonContent.readResponse(lesson.response_text);
    return `<div id="participantForm" class="cmcReflection">
      <p class="cmcEyebrow">${canEditCourse && previewMode ? 'Form preview · Answers will not be saved' : 'Your response'}</p>
      <p>Your answers are saved with your name and can be reviewed by course administrators.</p>
      ${items.map((q,i) => {
        const saved = existing.responses[i];
        const values = saved?.prompt === q.prompt ? saved.values : [];
        const controls = q.type === 'text'
          ? `<label class="cmcReflectionResponse"><textarea rows="4" maxlength="1500" aria-label="${escapeAttribute(q.prompt)}">${escapeHtml(values[0] || '')}</textarea></label>`
          : `<small>${q.type === 'multiple' ? 'Select all that apply' : 'Select one'}</small>` +
            q.options.map(option => `<label style="display:flex;align-items:baseline;gap:10px;padding:9px 0;cursor:pointer">
              <input style="width:18px;height:18px;flex:none;accent-color:#307970" type="${q.type === 'single' ? 'radio' : 'checkbox'}" name="answer${i}"
              value="${escapeAttribute(option)}" ${values.includes(option) ? 'checked' : ''}>
              <span>${escapeHtml(option)}</span></label>`).join('');
        return `<fieldset style="min-width:0;border:0;margin:24px 0;padding:0">
          <legend style="font-weight:700">${i+1}. ${escapeHtml(q.prompt)} ${q.required ? '(required)' : '(optional)'}</legend>
          ${controls}</fieldset>`;
      }).join('')}
      <p id="formMessage" role="status"></p>
    </div>`;
  }

  function reflectionHtml(lesson) {
    if (!lesson.reflection_prompt && !lesson.response_required) return '';
    return `<aside class="cmcReflection">
      <p class="cmcEyebrow">REFLECT</p>
      ${lesson.reflection_prompt ? `<div class="cmcReflectionPrompt">${CMCLessonContent.renderReflectionPrompt(lesson.reflection_prompt)}</div>` : ''}
      ${lesson.response_required ? `<label class="cmcReflectionResponse">
        <span>Your response</span>
        <textarea id="lessonResponse" rows="5" maxlength="5000" placeholder="Write your reflection here…">${escapeHtml(CMCLessonContent.questions(lesson.content).length ? CMCLessonContent.readResponse(lesson.response_text).reflection : lesson.response_text || '')}</textarea>
        <small id="lessonResponseMessage">Your response will be saved with your course progress.</small>
      </label>` : ''}
    </aside>`;
  }

  function lessonTypeLabel(formats) {
    const names = {article:'Written',video:'Video',image:'Image',reflection:'Reflection',resource:'Resource',form:'Form'};
    return formats.map(format => names[format]).filter(Boolean).join(' + ') || 'Written';
  }
  function escapeHtml(value){return String(value??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]))}
  function escapeAttribute(value){return escapeHtml(value)}
})();
