import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '@supabase/supabase-js';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import './style.css';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const supabase = url && key ? createClient(url, key) : null;
const empty = { workspaces: [], topics: [], questions: [] };
const storageKey = 'revision-map-v1';
const imageBucket = 'revision-note-images';
const imagePrefix = './note-image/';
const imageLimit = 5 * 1024 * 1024;
const imageTypes = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
};

async function compressNoteImage(file) {
  if (!Object.hasOwn(imageTypes, file.type) || !file.size) {
    throw new Error('Choose a JPEG, PNG, WebP, or GIF image.');
  }
  if (file.type === 'image/gif') return file;
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser could not prepare the image.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const compressed = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82));
    if (!compressed) throw new Error('This browser could not compress the image.');
    return scale === 1 && compressed.size >= file.size ? file : compressed;
  } finally {
    bitmap.close();
  }
}

function PrivateNoteImage({ path, blob, alt, title }) {
  const [source, setSource] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let objectUrl;
    async function loadImage() {
      try {
        let image = blob;
        if (!image) {
          if (!supabase) throw new Error('Sign-in required');
          const { data, error } = await supabase.storage.from(imageBucket).download(path);
          if (error) throw error;
          image = data;
        }
        if (!active) return;
        objectUrl = URL.createObjectURL(image);
        setSource(objectUrl);
      } catch {
        if (active) setFailed(true);
      }
    }
    loadImage();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, blob]);

  if (failed) return <span className="muted">Could not load image{alt && ' (' + alt + ')'}.</span>;
  return source ? <img src={source} alt={alt} title={title} /> : <span className="muted">Loading image…</span>;
}

function NoteMarkdown({ children, attachments }) {
  const components = React.useMemo(() => ({
    img({ src, alt = '', title }) {
      if (src?.startsWith(imagePrefix)) {
        const path = src.slice(imagePrefix.length);
        const blob = attachments?.find((item) => item.path === path)?.blob;
        return <PrivateNoteImage key={path} path={path} blob={blob} alt={alt} title={title} />;
      }
      return <img src={src} alt={alt} title={title} loading="lazy" />;
    },
  }), [attachments]);

  return <Markdown remarkPlugins={[remarkGfm]} components={components}>{children}</Markdown>;
}

const sample = {
  workspaces: [{ id: 'python', name: 'Python' }, { id: 'node', name: 'Node.js' }],
  topics: [
    { id: 'basics', workspace_id: 'python', parent_id: null, name: 'Basics', notes: '' },
    { id: 'functions', workspace_id: 'python', parent_id: 'basics', name: 'Functions', notes: '' },
    { id: 'collections', workspace_id: 'python', parent_id: 'basics', name: 'Collections', notes: '' },
    { id: 'concurrency', workspace_id: 'python', parent_id: null, name: 'Concurrency', notes: '' },
    { id: 'gil', workspace_id: 'python', parent_id: 'concurrency', name: 'GIL', notes: '# Global Interpreter Lock\n\nIn a GIL-enabled build of CPython, the lock limits Python bytecode execution to one thread at a time. Threads can still help with I/O-bound work.\n\n## When it matters\n\n- **I/O-bound work:** Threads can overlap time spent waiting.\n- **CPU-bound Python code:** Separate processes can run across multiple cores.' },
    { id: 'threads', workspace_id: 'python', parent_id: 'concurrency', name: 'Threads', notes: '' },
    { id: 'event-loop', workspace_id: 'node', parent_id: null, name: 'Event loop', notes: '' },
  ],
  questions: [{ id: 'sample-question', prompt: 'Why can threads help with I/O-bound work even with the GIL?', answer: 'While one thread waits on I/O, another can run Python code.', tags: ['gil', 'threads'] }],
};

async function load() {
  const results = await Promise.all(['workspaces', 'topics', 'questions'].map((table) =>
    supabase.from(table).select(table === 'questions' ? '*, question_topics(topic_id)' : '*').order('created_at').order('id')
  ));
  for (const result of results) if (result.error) throw result.error;
  const [workspaces, topics, questions] = results.map((result) => result.data);
  return { workspaces, topics, questions: questions.map(({ question_topics, ...question }) => ({
    ...question, tags: question_topics.map((link) => link.topic_id),
  })) };
}

const questionImportExample = JSON.stringify([
  { prompt: 'What is the GIL?', answer: 'The **Global Interpreter Lock**.' },
  { prompt: 'Why can threads help with I/O-bound work?' },
], null, 2);

function parseQuestionImport(raw) {
  let entries;
  try { entries = JSON.parse(raw); }
  catch { throw new Error('Enter valid JSON. Check for missing quotes or trailing commas.'); }
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('Enter a JSON array with at least one question.');
  }
  return entries.map((entry, index) => {
    const label = 'Question ' + (index + 1);
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(label + ' must be an object.');
    }
    if (typeof entry.prompt !== 'string' || !entry.prompt.trim()) {
      throw new Error(label + ' needs a non-empty "prompt" string.');
    }
    if (Object.hasOwn(entry, 'answer') && typeof entry.answer !== 'string') {
      throw new Error(label + ' needs a string for "answer", or you can omit it.');
    }
    const unknown = Object.keys(entry).find((key) => key !== 'prompt' && key !== 'answer');
    if (unknown) throw new Error(label + ' has an unrecognized field: ' + unknown);
    return { prompt: entry.prompt.trim(), answer: entry.answer ?? '' };
  });
}

function branchIds(topics, root) {
  const ids = new Set([root]);
  for (const parent of ids) {
    for (const topic of topics) if (topic.parent_id === parent) ids.add(topic.id);
  }
  return ids;
}

function Tree({ topics, selected, editing, onSelect, onEdit, onAdd }) {
  const [expanded, setExpanded] = useState(() => new Set());
  const children = new Map();
  for (const topic of topics) {
    if (!children.has(topic.parent_id)) children.set(topic.parent_id, []);
    children.get(topic.parent_id).push(topic);
  }

  function toggleBranch(id) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function branch(parent) {
    const items = children.get(parent);
    if (!items?.length) return null;

    return <ul className="branches">{items.map((topic) => {
      const isSelected = selected === topic.id;
      const childCount = children.get(topic.id)?.length ?? 0;
      const hasChildren = childCount > 0;
      const isCollapsed = !expanded.has(topic.id);
      return <li key={topic.id}>
        <div className={'map-card' + (hasChildren ? ' map-card-parent' : '') + (isSelected ? ' map-card-selected' : '')}>
          <button className="map-topic" aria-pressed={isSelected} onClick={() => onSelect(topic.id)}>{topic.name}</button>
          {hasChildren && <button className="branch-toggle" type="button"
            aria-label={(isCollapsed ? 'Expand ' : 'Collapse ') + topic.name + ' branch'}
            aria-expanded={!isCollapsed} onClick={() => toggleBranch(topic.id)}>
            {childCount}
          </button>}
          {editing && <button className="map-edit" type="button" aria-label={'Edit ' + topic.name}
            onClick={() => onEdit(topic.id)}>Edit</button>}
          {editing && <button className="map-add" aria-label={'Add subtopic under ' + topic.name} onClick={() => onAdd(topic.id)}>+</button>}
        </div>
        {!isCollapsed && branch(topic.id)}
      </li>;
    })}</ul>;
  }

  return branch(null);
}

function MindMap({ workspace, topics, selected, editing, onSelect, onEdit, onAdd }) {
  const [zoom, setZoom] = useState(100);
  const [panning, setPanning] = useState(false);
  const pan = React.useRef(null);

  function startPan(event) {
    if (event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest('button')) return;
    const viewport = event.currentTarget;
    pan.current = { x: event.clientX + viewport.scrollLeft, y: event.clientY + viewport.scrollTop };
    viewport.setPointerCapture(event.pointerId);
    setPanning(true);
  }

  function movePan(event) {
    if (!pan.current) return;
    event.currentTarget.scrollLeft = pan.current.x - event.clientX;
    event.currentTarget.scrollTop = pan.current.y - event.clientY;
  }

  function stopPan() {
    pan.current = null;
    setPanning(false);
  }

  return <div className="map-board">
    <div className={'map-viewport' + (panning ? ' is-panning' : '')} tabIndex={0}
      aria-label={workspace.name + ' mind map'} onPointerDown={startPan} onPointerMove={movePan}
      onLostPointerCapture={stopPan}>
      <div className="map-diagram" style={{ zoom: zoom / 100 }}>
        <div className="map-root">{workspace.name}</div>
        <Tree topics={topics} selected={selected} editing={editing} onSelect={onSelect} onEdit={onEdit} onAdd={onAdd} />
      </div>
    </div>
    <div className="map-zoom" role="group" aria-label="Canvas zoom">
      <button aria-label="Zoom out" disabled={zoom === 50} onClick={() => setZoom(zoom - 10)}>−</button>
      <button aria-label={'Reset zoom, currently ' + zoom + '%'} onClick={() => setZoom(100)}>{zoom}%</button>
      <button aria-label="Zoom in" disabled={zoom === 150} onClick={() => setZoom(zoom + 10)}>+</button>
    </div>
  </div>;
}


const minTreeWidth = 30;
const maxTreeWidth = 72;

function PaneDivider({ width, onResize }) {
  function resize(value) {
    onResize(Math.min(maxTreeWidth, Math.max(minTreeWidth, Math.round(value))));
  }

  function resizeFromPointer(event) {
    const { left, width: available } = event.currentTarget.parentElement.getBoundingClientRect();
    resize((event.clientX - left) / available * 100);
  }

  return <div className="pane-divider" role="separator" tabIndex={0}
    aria-label="Resize tree and notes" aria-orientation="vertical" aria-controls="topic-drawer"
    aria-valuemin={minTreeWidth} aria-valuemax={maxTreeWidth} aria-valuenow={width}
    aria-valuetext={width + '% tree width'}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
      resizeFromPointer(event);
    }}
    onPointerMove={(event) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) resizeFromPointer(event);
    }}
    onKeyDown={(event) => {
      const target = { ArrowLeft: width - 2, ArrowRight: width + 2, Home: minTreeWidth, End: maxTreeWidth }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      resize(target);
    }} />;
}

function ExpandedNotes({ topic, close }) {
  const ref = React.useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  return <dialog className="expanded-notes" ref={ref} aria-labelledby="expanded-notes-title" onClose={close}>
    <header className="heading">
      <h2 id="expanded-notes-title">{topic.name}</h2>
      <button type="button" aria-label="Close expanded notes" autoFocus onClick={() => ref.current.close()}>Close</button>
    </header>
    <article className="markdown">
      {topic.notes.trim() ? <NoteMarkdown>{topic.notes}</NoteMarkdown> : <p className="muted">No notes yet.</p>}
    </article>
  </dialog>;
}

function App() {
  const [session, setSession] = useState(undefined);
  const [data, setData] = useState(() => {
    if (supabase) return empty;
    try { return JSON.parse(localStorage.getItem(storageKey)) || sample; }
    catch { return sample; }
  });
  const [loadedFor, setLoadedFor] = useState(null);
  const [workspaceId, setWorkspaceId] = useState(null);
  const [topicId, setTopicId] = useState(null);
  const [tab, setTab] = useState('notes');
  const [treeWidth, setTreeWidth] = useState(60);
  const [editingMap, setEditingMap] = useState(false);
  const [editor, setEditor] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const userId = session?.user.id;

  useEffect(() => {
    if (!supabase) return;
    const { data: listener } = supabase.auth.onAuthStateChange((_event, current) => setSession(current));
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    load().then((value) => {
      if (!active) return;
      setData(value);
      setLoadedFor(userId);
    }).catch((failure) => {
      if (!active) return;
      setError(failure.message);
      setLoadFailed(true);
    });
    return () => { active = false; };
  }, [userId, loadAttempt]);

  const workspace = data.workspaces.find((item) => item.id === workspaceId) ?? data.workspaces[0];
  const topics = data.topics.filter((item) => item.workspace_id === workspace?.id);
  const topic = topics.find((item) => item.id === topicId);
  const questions = data.questions.filter((item) => item.tags.includes(topicId));
  function open(value) { setError(''); setEditor(value); }
  function select(id) { setTopicId(id); setTab('notes'); setEditor(null); setError(''); }

  async function perform(action) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function persist(next, operation) {
    if (operation) {
      const result = await operation;
      if (result.error) throw result.error;
    } else {
      localStorage.setItem(storageKey, JSON.stringify(next));
    }
    setData(next);
    setEditor(null);
  }

  function deleteBranch() {
    const ids = branchIds(topics, editor.id);
    return perform(async () => {
      const next = {
        ...data,
        topics: data.topics.filter((item) => !ids.has(item.id)),
        questions: data.questions.map((question) => ({
          ...question, tags: question.tags.filter((id) => !ids.has(id)),
        })),
      };
      await persist(next, supabase?.from('topics').delete().eq('id', editor.id).select('id').single());
      if (ids.has(topicId)) select(null);
    });
  }

  function importQuestions(entries) {
    return perform(async () => {
      const rows = entries.map((entry) => ({ id: crypto.randomUUID(), ...entry }));
      const next = {
        ...data,
        questions: [...data.questions, ...rows.map((row) => ({ ...row, tags: [topic.id] }))],
      };
      await persist(next, supabase?.rpc('import_topic_questions', { topic: topic.id, items: rows }));
    });
  }

  function addNoteImages(files) {
    return perform(async () => {
      const attachments = [];
      for (const file of files) {
        const blob = await compressNoteImage(file);
        if (blob.size > imageLimit) throw new Error(file.name + ' exceeds the 5 MB image limit after compression.');
        const path = userId + '/' + editor.id + '/' + crypto.randomUUID() + '.' + imageTypes[blob.type];
        const alt = file.name.replace(/[\\[\]\r\n]/g, ' ');
        attachments.push({ path, blob, markdown: '![' + alt + '](' + imagePrefix + path + ')' });
      }
      setEditor((current) => ({
        ...current,
        notes: [current.notes.trimEnd(), ...attachments.map((item) => item.markdown)].filter(Boolean).join('\n\n'),
        attachments: [...(current.attachments ?? []), ...attachments],
      }));
    });
  }

  function save(event) {
    event.preventDefault();
    const { kind, id = crypto.randomUUID(), name, parent, notes, prompt, answer, tags } = editor;
    if (kind === 'edit-topic' && parent !== null && (!topics.some((item) => item.id === parent) || branchIds(topics, id).has(parent))) {
      setError('Choose a parent outside this branch.');
      return;
    }
    if ((['workspace', 'topic', 'edit-topic'].includes(kind)) && !name.trim()) {
      setError('Enter a name.');
      return;
    }
    if (kind === 'question' && (!prompt.trim() || !tags.length)) {
      setError('Enter a question and select at least one topic.');
      return;
    }
    return perform(async () => {
      let next = data;
      let operation;
      if (kind === 'workspace') {
        const row = { id, name: name.trim() };
        next = { ...data, workspaces: [...data.workspaces, row] };
        operation = supabase?.from('workspaces').insert(row);
      } else if (kind === 'topic') {
        const row = { id, workspace_id: workspace.id, parent_id: parent, name: name.trim(), notes: '' };
        next = { ...data, topics: [...data.topics, row] };
        operation = supabase?.from('topics').insert(row);
      } else if (kind === 'edit-topic') {
        const changes = { name: name.trim(), parent_id: parent };
        next = { ...data, topics: data.topics.map((item) => item.id === id ? { ...item, ...changes } : item) };
        operation = supabase?.from('topics').update(changes).eq('id', id).select('id').single();
      } else if (kind === 'notes') {
        for (const { path, blob } of editor.attachments ?? []) {
          if (!notes.includes(imagePrefix + path)) continue;
          const { error: failure } = await supabase.storage.from(imageBucket).upload(path, blob, {
            contentType: blob.type, upsert: true,
          });
          if (failure) throw failure;
        }
        next = { ...data, topics: data.topics.map((item) => item.id === id ? { ...item, notes } : item) };
        operation = supabase?.from('topics').update({ notes }).eq('id', id).select('id').single();
      } else {
        const row = { id, prompt: prompt.trim(), answer, tags };
        const updated = data.questions.some((item) => item.id === id)
          ? data.questions.map((item) => item.id === id ? row : item)
          : [...data.questions, row];
        next = { ...data, questions: updated };
        operation = supabase?.rpc('save_question', { question: id, body: row.prompt, solution: answer, tags });
      }
      await persist(next, operation);
      if (kind === 'workspace') { setWorkspaceId(id); select(null); }
      if (kind === 'topic' && !editingMap) select(id);
    });
  }

  if (supabase && session === undefined) return <main className="center">Loading…</main>;
  if (supabase && !session) return <main className="center">
    <form className="auth panel" onSubmit={(event) => {
      event.preventDefault();
      const email = new FormData(event.currentTarget).get('email');
      setMessage('');
      perform(async () => {
        const { error: failure } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } });
        if (failure) throw failure;
        setMessage('Check your email for a sign-in link.');
      });
    }}>
      <h1>Revision Map</h1><label>Email<input name="email" type="email" required /></label>
      <button className="primary" disabled={busy}>Send sign-in link</button>
      {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    </form>
  </main>;
  if (supabase && loadedFor !== userId) return <main className="center">
    {loadFailed ? <div><p role="alert">{error}</p><button onClick={() => {
      setLoadFailed(false); setError(''); setLoadAttempt((attempt) => attempt + 1);
    }}>Retry</button></div> : 'Loading your workspace…'}
  </main>;

  const change = (field, value) => setEditor((current) => ({ ...current, [field]: value }));
  return <>
    <header className="top">
      <div className="brand"><span aria-hidden="true">✳</span> Revision Map</div>
      {supabase ? <button disabled={busy} onClick={() => perform(async () => {
        const { error: failure } = await supabase.auth.signOut();
        if (failure) throw failure;
        setLoadedFor(null); select(null); setWorkspaceId(null); setMessage('');
      })}>Sign out</button> : <span className="muted">Saved on this device</span>}
    </header>
    <main className="shell">
      <nav className="workspace-tabs" aria-label="Workspaces">
        {data.workspaces.map((item) => <button key={item.id} aria-pressed={workspace?.id === item.id}
          onClick={() => { setWorkspaceId(item.id); setEditingMap(false); select(null); }}>{item.name}</button>)}
        <button onClick={() => open({ kind: 'workspace', name: '' })}>+ New tab</button>
      </nav>
      {error && !editor && <p role="alert" className="error">{error}</p>}
      <div className={'layout' + (topic ? ' with-drawer' : '')} style={{ '--tree-width': treeWidth + '%' }}>
        <section className="panel outline">
          <div className="heading"><h1>{workspace ? 'Topics' : 'Workspaces'}</h1>
            {workspace && <div className="map-actions">
              {editingMap && <button onClick={() => open({ kind: 'topic', name: '', parent: null })}>+ Topic</button>}
              <button className={editingMap ? 'primary' : undefined} aria-pressed={editingMap} onClick={() => {
                setEditingMap(!editingMap);
                select(null);
              }}>{editingMap ? 'Done editing' : 'Edit map'}</button>
            </div>}
          </div>
          {workspace ? <MindMap key={workspace.id} workspace={workspace} topics={topics} selected={topicId}
            editing={editingMap} onSelect={select} onEdit={(id) => {
              const node = topics.find((item) => item.id === id);
              open({ kind: 'edit-topic', id, name: node.name, parent: node.parent_id });
            }} onAdd={(parent) => open({ kind: 'topic', name: '', parent })} /> : <p className="muted">Create a tab for a subject you want to revise.</p>}
        </section>
        {topic && <PaneDivider width={treeWidth} onResize={setTreeWidth} />}
        {topic && <aside id="topic-drawer" className="panel drawer" aria-label={topic.name + ' topic'}>
          <div className="heading"><h2>{topic.name}</h2><button className="icon" aria-label="Close topic" onClick={() => select(null)}>×</button></div>
          <nav className="detail-tabs" aria-label="Topic sections">
            <button aria-pressed={tab === 'notes'} onClick={() => setTab('notes')}>Notes</button>
            <button aria-pressed={tab === 'questions'} onClick={() => setTab('questions')}>Questionnaire <span>{questions.length}</span></button>
          </nav>
          <div className="drawer-content" key={topic.id + tab}>
            {tab === 'notes' ? <>
              <div className="actions">
                <button type="button" aria-label="Open notes in a larger view" title="Open larger view"
                  onClick={() => open({ kind: 'expanded-notes' })}>{'<>'}</button>
                <button onClick={() => open({ kind: 'notes', id: topic.id, notes: topic.notes })}>Edit notes</button>
              </div>
              {topic.notes.trim() ? <article className="markdown"><NoteMarkdown>{topic.notes}</NoteMarkdown></article> :
                <p className="muted">Add your Markdown notes for this topic.</p>}
            </> : <>
              <div className="actions">
                <button onClick={() => open({ kind: 'import-questions' })}>Import JSON</button>
                <button className="primary" onClick={() => open({ kind: 'question', prompt: '', answer: '', tags: [topic.id] })}>+ Question</button>
              </div>
              {questions.length ? questions.map((question) => <article key={question.id} className="question">
                <div className="question-title"><h3>{question.prompt}</h3><button onClick={() => open({ ...question, kind: 'question' })}>Edit</button></div>
                <div className="tags">{question.tags.map((tag) => {
                  const item = data.topics.find((entry) => entry.id === tag);
                  return item && <span key={tag}>{item.name}</span>;
                })}</div>
                {question.answer.trim() && <details><summary>Show answer</summary><div className="markdown">
                  <Markdown remarkPlugins={[remarkGfm]}>{question.answer}</Markdown>
                </div></details>}
              </article>) : <p className="muted">Add a previous question for this topic.</p>}
            </>}
          </div>
        </aside>}
      </div>
    </main>
    {editor?.kind === 'expanded-notes' && topic ? <ExpandedNotes topic={topic} close={() => setEditor(null)} /> :
      editor?.kind === 'import-questions' ? <QuestionImport topic={topic} busy={busy} error={error}
      onImport={importQuestions} onBack={() => setError('')}
      close={() => { if (!busy) { setEditor(null); setError(''); } }} /> : editor && <Editor editor={editor} data={data} topics={topics} change={change} busy={busy} error={error} save={save}
      onDelete={deleteBranch} onAddNoteImages={supabase ? addNoteImages : undefined}
      close={() => { if (!busy) { setEditor(null); setError(''); } }} />}
  </>;
}

function QuestionImport({ topic, busy, error, onImport, onBack, close }) {
  const ref = React.useRef(null);
  const [raw, setRaw] = useState('');
  const [preview, setPreview] = useState(null);
  const [validation, setValidation] = useState('');
  useEffect(() => { ref.current.showModal(); }, []);

  function submit(event) {
    event.preventDefault();
    if (preview) return onImport(preview);
    try {
      setPreview(parseQuestionImport(raw));
      setValidation('');
    } catch (failure) {
      setValidation(failure.message);
    }
  }

  return <dialog ref={ref} aria-labelledby="import-title" onCancel={(event) => { event.preventDefault(); close(); }}>
    <form onSubmit={submit}>
      <h2 id="import-title">Import questions</h2>
      <p className="import-topic">Topic <strong>{topic.name}</strong></p>
      {preview ? <ol className="import-preview" aria-label="Question preview">
        {preview.map(({ prompt, answer }, index) => <li key={index}>
          <strong>{prompt}</strong>
          {answer.trim() ? <div className="markdown"><Markdown remarkPlugins={[remarkGfm]}>{answer}</Markdown></div> :
            <p className="muted">No answer</p>}
        </li>)}
      </ol> : <>
        <label>JSON questions<textarea className="import-json" autoFocus rows={9}
          value={raw} onChange={(event) => { setRaw(event.target.value); setValidation(''); }} spellCheck={false} /></label>
        <details className="import-example">
          <summary>Example JSON</summary>
          <pre>{questionImportExample}</pre>
          <button type="button" onClick={() => { setRaw(questionImportExample); setValidation(''); }}>Use example</button>
        </details>
      </>}
      {(validation || error) && <p className="error" role="alert">{validation || error}</p>}
      <div className="actions">
        <button type="button" onClick={close} disabled={busy}>Cancel</button>
        {preview && <button type="button" disabled={busy} onClick={() => { setPreview(null); onBack(); }}>Back to JSON</button>}
        <button className="primary" disabled={busy}>{busy ? 'Importing…' : preview
          ? 'Import ' + preview.length + (preview.length === 1 ? ' question' : ' questions')
          : 'Preview questions'}</button>
      </div>
    </form>
  </dialog>;
}

function Editor({ editor, data, topics, change, busy, error, save, onDelete, onAddNoteImages, close }) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const editingNotes = editor.kind === 'notes';
  const editingTopic = editor.kind === 'edit-topic';
  const descendants = editingTopic ? branchIds(topics, editor.id) : null;
  const ref = React.useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  const title = { workspace: 'New workspace tab', topic: editor.parent ? 'Add subtopic' : 'Add topic', 'edit-topic': 'Edit topic', notes: 'Edit notes', question: editor.id ? 'Edit question' : 'Add question' }[editor.kind];
  return <dialog ref={ref} className={editingNotes ? 'notes-dialog' : undefined} aria-labelledby="editor-title" onCancel={(event) => { event.preventDefault(); close(); }}>
    <form onSubmit={confirmDelete ? (event) => { event.preventDefault(); onDelete(); } : save}>
      <div className="heading">
        <h2 id="editor-title">{title}</h2>
        {editingNotes && <button type="button" aria-pressed={showPreview} onClick={() => setShowPreview(!showPreview)}>
          {showPreview ? 'Hide preview' : 'Preview'}
        </button>}
      </div>
      <fieldset disabled={busy} className="fields">
        {!confirmDelete && ['workspace', 'topic', 'edit-topic'].includes(editor.kind) && <label>Name<input autoFocus required value={editor.name} onChange={(event) => change('name', event.target.value)} /></label>}
        {editingTopic && !confirmDelete && <label>Move branch under
          <select value={editor.parent ?? ''} onChange={(event) => change('parent', event.target.value || null)}>
            <option value="">Workspace root</option>
            {topics.filter((item) => !descendants.has(item.id)).map((item) => {
              const parent = topics.find((node) => node.id === item.parent_id);
              return <option key={item.id} value={item.id}>{parent ? parent.name + ' / ' : ''}{item.name}</option>;
            })}
          </select>
        </label>}
        {confirmDelete && <p>Delete <strong>{topics.find((node) => node.id === editor.id)?.name}</strong> and all its subtopics? This removes {descendants.size} {descendants.size === 1 ? 'topic' : 'topics'} and their notes.</p>}
        {editingNotes && <>
          <div className={'notes-editor' + (showPreview ? ' with-preview' : '')}>
            <label>Markdown
              <textarea autoFocus rows={16} value={editor.notes} onChange={(event) => change('notes', event.target.value)} />
            </label>
            {showPreview && <section className="notes-preview" aria-labelledby="notes-preview-title">
              <h3 id="notes-preview-title">Preview</h3>
              <div className="markdown">
                {editor.notes.trim() ? <NoteMarkdown attachments={editor.attachments}>{editor.notes}</NoteMarkdown> :
                  <p className="muted">Your preview will appear here.</p>}
              </div>
            </section>}
          </div>
          {onAddNoteImages && <>
            <label>Upload images
              <input type="file" multiple accept={Object.keys(imageTypes).join(',')} aria-describedby="note-image-hint"
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files);
                  event.currentTarget.value = '';
                  if (files.length) onAddNoteImages(files);
                }} />
            </label>
            <p className="muted" id="note-image-hint">Images are prepared on your device and uploaded when you save. Up to 5 MB per image after compression.</p>
          </>}
        </>}
        {editor.kind === 'question' && <>
          <label>Question<textarea autoFocus required rows="3" value={editor.prompt} onChange={(event) => change('prompt', event.target.value)} /></label>
          <label>Answer (optional Markdown)<textarea rows="4" value={editor.answer} onChange={(event) => change('answer', event.target.value)} /></label>
          <fieldset className="tag-options"><legend>Topic tags</legend>
            {data.workspaces.map((workspace) => {
              const topics = data.topics.filter((item) => item.workspace_id === workspace.id);
              return topics.length > 0 && <div key={workspace.id}><strong>{workspace.name}</strong>
                {topics.map((topic) => <label key={topic.id}>
                  <input type="checkbox" checked={editor.tags.includes(topic.id)} onChange={(event) =>
                    change('tags', event.target.checked ? [...editor.tags, topic.id] : editor.tags.filter((id) => id !== topic.id))
                  } />{data.topics.find((item) => item.id === topic.parent_id)?.name && data.topics.find((item) => item.id === topic.parent_id).name + ' / '}{topic.name}
                </label>)}
              </div>;
            })}
          </fieldset>
        </>}
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        {editingTopic && !confirmDelete && <button className="delete-topic" type="button" onClick={() => setConfirmDelete(true)} disabled={busy}>Delete branch</button>}
        <button type="button" onClick={confirmDelete ? () => setConfirmDelete(false) : close} disabled={busy}>{confirmDelete ? 'Back' : 'Cancel'}</button>
        <button className={confirmDelete ? 'danger' : 'primary'} disabled={busy}>{busy ? 'Saving…' : confirmDelete ? 'Delete branch' : 'Save'}</button>
      </div>
    </form>
  </dialog>;
}

createRoot(document.getElementById('root')).render(<App />);
