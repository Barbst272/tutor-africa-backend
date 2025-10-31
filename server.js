
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import dayjs from 'dayjs';
import cron from 'node-cron';
import PDFDocument from 'pdfkit';
import bcrypt from 'bcryptjs';

import db from './db.js';
import { llmGenerate } from './llm.js';

dotenv.config();
const app = express();
const PORT = process.env.PORT || 8080;
const ORIGIN = process.env.ORIGIN || '*';
const JWT_SECRET = process.env.JWT_SECRET || 'change-me-now';

const upload = multer({ dest: path.join(process.cwd(),'server','uploads') });

app.use(cors({ origin: ORIGIN }));
app.use(express.json({ limit:'4mb' }));
app.use('/uploads', express.static(path.join(process.cwd(),'server','uploads')));

const row = (sql, p=[]) => db.prepare(sql).get(p);
const all = (sql, p=[]) => db.prepare(sql).all(p);
const run = (sql, p=[]) => db.prepare(sql).run(p);

/* ---------- Auth ---------- */
function authMiddleware(req,res,next){
  try{
    const auth = (req.headers.authorization||'').replace('Bearer ','').trim();
    if(!auth) return res.status(401).json({ error:'Unauthorized' });
    req.user = jwt.verify(auth, JWT_SECRET);
    next();
  }catch{ return res.status(401).json({ error:'Unauthorized' }); }
}

function requireRole(role){
  return (req,res,next)=>{
    if(!req.user) return res.status(401).json({ error:'Unauthorized' });
    if(req.user.role!==role) return res.status(403).json({ error:'Forbidden' });
    next();
  };
}

app.post('/api/auth/register', (req,res)=>{
  const { full_name, email, password, role='teacher' } = req.body||{};
  if(!full_name || !email || !password) return res.status(400).json({ error:'All fields required' });
  const exists = row('SELECT id FROM users WHERE email=?', [email]);
  if(exists) return res.status(400).json({ error:'Email already exists' });
  const hash = bcrypt.hashSync(password, 10);
  const info = run('INSERT INTO users(email,password_hash,role,full_name) VALUES (?,?,?,?)', [email, hash, role, full_name]);
  if(role==='teacher'){
    run('INSERT INTO teachers(user_id,subject,level,school,location) VALUES (?,?,?,?,?)', [info.lastInsertRowid, null, null, null, null]);
  }
  res.json({ message:'Registered successfully' });
});

app.post('/api/auth/login', (req,res)=>{
  const { email, password } = req.body||{};
  if(!email || !password) return res.status(400).json({ error:'Email/password required' });
  const u = row('SELECT * FROM users WHERE email=?', [email]);
  if(!u || !bcrypt.compareSync(password, u.password_hash)) return res.status(401).json({ error:'Invalid credentials' });
  const token = jwt.sign({ uid:u.id, role:u.role, name:u.full_name }, JWT_SECRET, { expiresIn:'12h' });
  res.json({ token, role:u.role, name:u.full_name });
});

/* ---------- Quotes ---------- */
app.get('/api/quotes', (req,res)=>{
  const qs = all('SELECT quote, author FROM quotes');
  if(!qs.length) return res.json({ quote:'Teaching is touching lives forever.', author:'Anonymous' });
  const idx = Math.floor((dayjs().dayOfYear() % qs.length));
  res.json(qs[idx]);
});

/* ---------- Notes ---------- */
app.post('/api/notes/generate', authMiddleware, async (req,res)=>{
  const { subject='General', grade='General', topic='Topic', difficulty='medium', length='detailed', imageText='' } = req.body||{};
  const teacherId = row('SELECT id FROM teachers WHERE user_id=?', [req.user.uid])?.id || null;
  const system = 'You are an expert Nigerian curriculum educator. Return clear, structured lesson notes with headings and a short quiz with answers.';
  const user = `Create ${length} ${difficulty}-level lesson notes on "${topic}" for ${grade} ${subject}. Include: Overview, Learning Objectives, Step-by-step content with examples, and 3 quiz questions with short answers.`;
  let content = `# ${topic}\nThis is a fallback note for ${subject} ${grade}.`; let providerUsed=null, modelUsed=null;
  try{
    const out = await llmGenerate({ system, user });
    if(out?.text) content = out.text; providerUsed = out?.provider||null; modelUsed = out?.model||null;
  }catch{}
  run(`INSERT INTO notes_log(teacher_id,subject,grade,topic,mode,content,difficulty,length_pref,model_used,provider_used,status) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [teacherId, subject, grade, topic, 'Custom', content, difficulty, length, modelUsed, providerUsed, 'submitted']);
  const week = dayjs().startOf('week').format('YYYY-MM-DD');
  if(teacherId) run(`INSERT INTO teacher_submissions(teacher_id,submission_type,week) VALUES (?,?,?)`, [teacherId,'note',week]);
  res.json({ content, providerUsed });
});

/* ---------- Worksheets ---------- */
app.post('/api/worksheets/generate', authMiddleware, async (req,res)=>{
  const { subject='General', grade='General', topic='Topic', wtype='Practice Questions', question_count=5, difficulty='easy', format='mixed' } = req.body||{};
  const teacherId = row('SELECT id FROM teachers WHERE user_id=?', [req.user.uid])?.id || null;
  const system = 'You are an assessment designer for Nigerian schools. Output strictly JSON with header, topic, questions[], answerKey[], markingScheme[], taxonomyTags[].';
  const user = `Create ${question_count} ${format}-type ${difficulty} questions for ${subject} ${grade} on "${topic}". Include marking scheme and Bloom's Taxonomy tag per question.`;
  let payload = { header:`${subject} • ${grade} • ${wtype}`, topic, questions:[], answerKey:[], markingScheme:[], taxonomyTags:[] };
  try{
    const out = await llmGenerate({ system, user, jsonMode:true });
    const parsed = JSON.parse(out.text||'{}');
    if(parsed && parsed.questions) payload = parsed;
  }catch{}
  run(`INSERT INTO lesson_plans(teacher_id,subject,grade,topic,content,status) VALUES (?,?,?,?,?,?)`, [teacherId,subject,grade,topic,JSON.stringify(payload),'submitted']);
  const week = dayjs().startOf('week').format('YYYY-MM-DD');
  if(teacherId) run(`INSERT INTO teacher_submissions(teacher_id,submission_type,week) VALUES (?,?,?)`, [teacherId,'plan',week]);
  res.json(payload);
});

app.post('/api/worksheets/export/pdf', authMiddleware, (req,res)=>{
  const { header='Worksheet', topic='Topic', questions=[], answerKey=[] } = req.body||{};
  res.setHeader('Content-Type','application/pdf');
  res.setHeader('Content-Disposition','attachment; filename="worksheet.pdf"');
  const doc = new PDFDocument({ margin:36, size:'A4' });
  doc.pipe(res);
  doc.fontSize(16).text(header, { underline:true });
  doc.moveDown().fontSize(12).text(`Topic: ${topic}`);
  doc.moveDown();
  (questions||[]).forEach((q,i)=> doc.text(`${i+1}. ${q}`));
  doc.addPage().fontSize(14).text('Answer Key', { underline:true });
  doc.moveDown().fontSize(12);
  (answerKey||[]).forEach((a,i)=> doc.text(`${i+1}. ${a}`));
  doc.end();
});

/* ---------- Upload ---------- */
app.post('/api/upload', authMiddleware, upload.single('file'), (req,res)=>{
  if(!req.file) return res.status(400).json({ error:'No file' });
  res.json({ path:`/uploads/${req.file.filename}`, original:req.file.originalname });
});

/* ---------- Chatbot ---------- */
function messagesForChat(id, limit=20){
  return all(`SELECT role, content FROM chat_messages WHERE chat_id=? ORDER BY id DESC LIMIT ?`, [id, limit]).reverse();
}
app.post('/api/chat/start', authMiddleware, (req,res)=>{
  const { title='New Chat', role='Teacher' } = req.body || {};
  const r = run(`INSERT INTO chats(title) VALUES (?)`, [title]);
  const system = `You are Tutor Africa's ${role} assistant. Be concise, supportive, and align with Nigerian curriculum.`;
  run(`INSERT INTO chat_messages(chat_id,role,content) VALUES (?,?,?)`, [r.lastInsertRowid,'system',system]);
  res.json({ chatId:r.lastInsertRowid });
});
app.get('/api/chat/:id', authMiddleware, (req,res)=>{
  const id = Number(req.params.id);
  const messages = all(`SELECT role, content, created_at FROM chat_messages WHERE chat_id=? ORDER BY id ASC`, [id]);
  res.json({ chatId:id, messages });
});
app.post('/api/chat/:id/message', authMiddleware, async (req,res)=>{
  try{
    const id = Number(req.params.id);
    const { content } = req.body || {};
    if(!content) return res.status(400).json({ error:'Empty message' });
    run(`INSERT INTO chat_messages(chat_id,role,content) VALUES (?,?,?)`, [id,'user',String(content).trim()]);
    const ctx = messagesForChat(id, 20);
    const systemMsg = ctx.find(m=>m.role==='system')?.content || 'You are Tutor Africa Assistant.';
    const userPack = ctx.filter(m=>m.role!=='system');
    const out = await llmGenerate({ system: systemMsg, user: userPack });
    const reply = out?.text || 'Sorry, I could not respond.';
    run(`INSERT INTO chat_messages(chat_id,role,content) VALUES (?,?,?)`, [id,'assistant',reply]);
    res.json({ reply, providerUsed: process.env.LLM_PROVIDER || null });
  }catch(e){ res.status(500).json({ error:'Chat failed' }); }
});

/* ---------- Admin ---------- */
app.get('/api/admin/notes', authMiddleware, requireRole('admin'), (req,res)=>{
  const rows = all(`SELECT n.id,n.subject,n.grade,n.topic,n.status,n.created_at,
    (SELECT full_name FROM users u JOIN teachers t ON t.user_id=u.id WHERE t.id=n.teacher_id) AS teacher_name
    FROM notes_log n ORDER BY n.created_at DESC`);
  res.json(rows);
});
app.get('/api/admin/lesson-plans', authMiddleware, requireRole('admin'), (req,res)=>{
  const rows = all(`SELECT lp.id,lp.subject,lp.grade,lp.topic,lp.status,lp.created_at,
    (SELECT full_name FROM users u JOIN teachers t ON t.user_id=u.id WHERE t.id=lp.teacher_id) AS teacher_name
    FROM lesson_plans lp ORDER BY lp.created_at DESC`);
  res.json(rows);
});
app.post('/api/admin/approve', authMiddleware, requireRole('admin'), (req,res)=>{
  const { entityType, entityId, action, reason } = req.body || {};
  if(!['note','lesson_plan'].includes(entityType) || !['approved','rejected'].includes(action))
    return res.status(400).json({ error:'Invalid entity/action' });
  run(`INSERT INTO approvals(entity_type,entity_id,admin_user_id,action,reason) VALUES (?,?,?,?,?)`,
      [entityType, entityId, req.user.uid, action, reason||null]);
  if(entityType==='lesson_plan'){
    run(`UPDATE lesson_plans SET status=?, updated_at=datetime('now') WHERE id=?`, [action==='approved'?'approved':'rejected', entityId]);
  }else{
    run(`UPDATE notes_log SET status=? WHERE id=?`, [action==='approved'?'approved':'rejected', entityId]);
  }
  res.json({ ok:true });
});
app.get('/api/comments', authMiddleware, (req,res)=>{
  const { entityType, entityId } = req.query;
  res.json(all(`SELECT * FROM comments WHERE entity_type=? AND entity_id=? ORDER BY created_at ASC`, [entityType, entityId]));
});
app.post('/api/comments', authMiddleware, (req,res)=>{
  const { entityType, entityId, body } = req.body||{};
  if(!entityType || !entityId || !body) return res.status(400).json({ error:'Missing fields' });
  run(`INSERT INTO comments(entity_type,entity_id,author_role,author_id,body) VALUES (?,?,?,?,?)`,
      [ 'note', entityId, req.user.role, req.user.uid, body.trim() ]);
  res.json({ ok:true });
});

/* ---------- Reminders ---------- */
app.get('/api/reminders', authMiddleware, (req,res)=>{
  const teacherId = row('SELECT id FROM teachers WHERE user_id=?', [req.user.uid])?.id || null;
  const week = dayjs().startOf('week').format('YYYY-MM-DD');
  const missingNotes = teacherId && !row(`SELECT 1 AS x FROM teacher_submissions WHERE teacher_id=? AND submission_type='note' AND week=?`, [teacherId, week]);
  const missingPlans = teacherId && !row(`SELECT 1 AS x FROM teacher_submissions WHERE teacher_id=? AND submission_type='plan' AND week=?`, [teacherId, week]);
  res.json({ missingNotes: !!missingNotes, missingPlans: !!missingPlans });
});

// Daily 18:00 check (console log for now)
cron.schedule('0 18 * * *', ()=>{
  const week = dayjs().startOf('week').format('YYYY-MM-DD');
  const dueNotes = all(`SELECT u.full_name FROM teachers t JOIN users u ON u.id=t.user_id
    WHERE NOT EXISTS (SELECT 1 FROM teacher_submissions s WHERE s.teacher_id=t.id AND s.submission_type='note' AND s.week=?)`, [week]);
  const duePlans = all(`SELECT u.full_name FROM teachers t JOIN users u ON u.id=t.user_id
    WHERE NOT EXISTS (SELECT 1 FROM teacher_submissions s WHERE s.teacher_id=t.id AND s.submission_type='plan' AND s.week=?)`, [week]);
  if(dueNotes.length || duePlans.length){
    console.log('[Reminder]', { week, dueNotes: dueNotes.length, duePlans: duePlans.length });
  }
});

app.listen(PORT, ()=> console.log(`Tutor Africa API running on http://localhost:${PORT}`));
