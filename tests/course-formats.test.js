const assert = require('node:assert/strict');
const codec = require('../lesson-content');

function expectThrows(fn, messagePattern) {
  assert.throws(fn, messagePattern);
}

const oldMarkdown = '## Apostolic foundations\n- **Multiplication**\n> Scripture quotation';
assert.equal(codec.lessonBody(oldMarkdown), oldMarkdown, 'Legacy Markdown must be returned unchanged.');
assert.equal(codec.validateContent(oldMarkdown), oldMarkdown, 'Legacy Markdown must not be wrapped or rewritten.');
assert.deepEqual(codec.lessonFormats(oldMarkdown, {lesson_type:'article'}), ['article']);
assert.match(codec.render(oldMarkdown), /<h3>Apostolic foundations<\/h3>/);
assert.match(codec.render(oldMarkdown), /<blockquote>Scripture quotation<\/blockquote>/);

const legacyVideo = {
  lesson_type:'video',
  video_url:'https://www.youtube.com/watch?v=1234567',
  image_url:'/assets/discover-apostolic-cycle.svg',
  reflection_prompt:'What will you apply?',
  resource_url:'https://example.org/handout'
};
assert.deepEqual(codec.lessonFormats(oldMarkdown, legacyVideo),
  ['article','video','image','reflection','resource'],
  'Existing lessons should infer all filled components.');

const selected = ['article','video','image','reflection'];
const stored = codec.serializeLesson(selected, oldMarkdown);
assert.ok(stored.startsWith(codec.LESSON_PREFIX));
assert.equal(codec.lessonBody(stored), oldMarkdown);
assert.deepEqual(codec.lessonFormats(stored, {lesson_type:'article'}), selected);
assert.equal(codec.render(stored), codec.render(oldMarkdown));
assert.equal(codec.validateContent(stored), stored, 'The stored multi-format envelope must round-trip.');

const emptyLesson = codec.serializeLesson(['video','reflection'], '');
assert.equal(codec.lessonBody(emptyLesson), '', 'Empty selected formats must persist.');
assert.deepEqual(codec.lessonFormats(emptyLesson, {lesson_type:'article'}), ['video','reflection']);

const formatted = codec.serializeDelta([
  {insert:'A scripture passage\n',attributes:{blockquote:true}},
  {insert:'Bold words',attributes:{bold:true}},
  {insert:'\n'}
]);
assert.deepEqual(codec.lessonFormats(codec.serializeLesson(['article','video'],formatted)), ['article','video']);
assert.match(codec.render(codec.serializeLesson(['article','video'],formatted)), /<blockquote>/);
assert.match(codec.render(codec.serializeLesson(['article','video'],formatted)), /<strong>Bold words<\/strong>/);

const injection = codec.serializeDelta([
  {insert:'Dangerous',attributes:{link:'javascript:alert(1)'}},
  {insert:'\n'}
]);
assert.ok(!codec.render(codec.serializeLesson(['article'],injection)).includes('javascript:'));
assert.match(codec.render(codec.serializeLesson(['article'],injection)), /Dangerous/);
expectThrows(() => codec.serializeLesson(['unknown'], 'content'), /supported lesson format/);
expectThrows(() => codec.serializeLesson([], 'content'), /at least one/);
expectThrows(() => codec.validateContent(codec.LESSON_PREFIX + 'broken'), /could not be read/);
expectThrows(() => codec.validateContent(
  codec.LESSON_PREFIX + JSON.stringify({formats:['article'],content:codec.LESSON_PREFIX + '{}'})
), /invalid/);
expectThrows(() => codec.serializeLesson(['article'], 'x'.repeat(codec.MAX_LENGTH)), /50,000/);

console.log('Course multi-format compatibility, safety and rendering checks passed.');

const parts = ['https://youtu.be/second12345','https://vimeo.com/123456'];
const multipart = codec.serializeLesson(selected,formatted,parts);
assert.deepEqual(codec.extraVideos(codec.validateContent(multipart)), parts);
assert.equal(codec.lessonBody(multipart),formatted);
assert.deepEqual(codec.extraVideos(oldMarkdown),[]);
assert.equal(codec.serializeLesson(selected,oldMarkdown,[]),stored);
assert.throws(() => codec.validateContent(codec.LESSON_PREFIX + JSON.stringify({
  formats:selected, content:'', extraVideos:['javascript:alert(1)']
})), /HTTPS/);

const firstVideo = 'https://youtu.be/first123456';
const readParts = content => codec.lessonParts({video_url:firstVideo,content});
assert.deepEqual(readParts(multipart).map(p => p.body), ['', '', formatted]);
const combined = codec.serializeLesson(selected, 'Wrap up', parts, [formatted,'Discuss']);
assert.deepEqual(readParts(codec.validateContent(combined)), [
  {url:firstVideo, body:formatted}, {url:parts[0], body:'Discuss'}, {url:parts[1], body:'Wrap up'}
]);
assert.equal(codec.validateContent(multipart), multipart);
assert.equal(readParts(codec.serializeLesson(selected,'Draft',[''],['Intro']))[1].body,'Draft');
assert.throws(() => codec.serializeLesson(selected,'',parts,['missing']), /number/);
assert.throws(() => codec.serializeLesson(selected,'',parts,[multipart,'']), /section/);
assert.throws(() => codec.serializeLesson(selected,'',parts,['x'.repeat(49990),'']), /50,000/);
assert.throws(() => codec.validateContent(codec.LESSON_PREFIX + JSON.stringify({
  formats:selected, content:'', extraVideos:parts, partBodies:[codec.PREFIX+'invalid','']
})));

const questions = [
  {type:'multiple',prompt:'Interests?',options:['Plant','Support'],required:true},
  {type:'text',prompt:'Other thoughts?',options:[],required:false},
  {type:'single',prompt:'Contact?',options:['Yes','No'],required:true}
];
const form = codec.serializeLesson(['article','form'], formatted, parts, ['A','B'],questions);
assert.deepEqual(codec.questions(codec.validateContent(form)),questions);
assert.deepEqual(codec.questions(stored),[]);
assert.throws(()=>codec.serializeLesson(['form'],'',[],[],[]),/questions/);
assert.throws(()=>codec.validateQuestions([{...questions[0],options:['A','A']}]),/choices/);
const answers = [['Plant','Support'],[],['No']];
const response = codec.readResponse(codec.formResponse(questions,answers,'My reflection'));
assert.deepEqual(response.responses.map(r => r.values),answers);
assert.equal(response.reflection,'My reflection');
assert.throws(()=>codec.formResponse(questions,[[],[],['No']]),/question 1/);
assert.throws(()=>codec.formResponse(questions,[['Invalid'],[],['No']]),/question 1/);
assert.throws(()=>codec.formResponse(questions,[['Plant'],[],['Yes','No']]),/question 3/);
assert.throws(()=>codec.formResponse(questions,[['Plant'],['a'.repeat(1501)],['Yes']]),/1,500/);
console.log('Lesson form storage, response validation and contact opt-out checks passed.');
