
import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const db = new Database(path.join(__dirname, 'data.sqlite'));
db.pragma('journal_mode = WAL');

db.exec(`
/* Users & Roles */
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE,
  password_hash TEXT,
  role TEXT CHECK(role IN ('admin','teacher','student')) NOT NULL DEFAULT 'teacher',
  full_name TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS teachers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER UNIQUE,
  subject TEXT, level TEXT, school TEXT, location TEXT,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

/* Content */
CREATE TABLE IF NOT EXISTS notes_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER,
  subject TEXT, grade TEXT, topic TEXT,
  mode TEXT, content TEXT,
  difficulty TEXT, length_pref TEXT,
  model_used TEXT, provider_used TEXT,
  status TEXT DEFAULT 'submitted',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS lesson_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER,
  subject TEXT, grade TEXT, topic TEXT, content TEXT,
  status TEXT CHECK(status IN ('draft','submitted','approved','rejected')) DEFAULT 'submitted',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT CHECK(entity_type IN ('note','lesson_plan')) NOT NULL,
  entity_id INTEGER NOT NULL,
  admin_user_id INTEGER NOT NULL,
  action TEXT CHECK(action IN ('approved','rejected')) NOT NULL,
  reason TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT CHECK(entity_type IN ('note','lesson_plan')) NOT NULL,
  entity_id INTEGER NOT NULL,
  author_role TEXT CHECK(author_role IN ('admin','teacher')) NOT NULL,
  author_id INTEGER,
  body TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

/* Students & Progress */
CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT, level TEXT
);
CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER, full_name TEXT, reg_no TEXT UNIQUE,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY(class_id) REFERENCES classes(id)
);
CREATE TABLE IF NOT EXISTS enrollments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER, subject TEXT,
  UNIQUE(student_id, subject),
  FOREIGN KEY(student_id) REFERENCES students(id)
);
CREATE TABLE IF NOT EXISTS progress_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  subject TEXT NOT NULL,
  metric TEXT CHECK(metric IN ('note_quiz','worksheet_score','attendance','assignment','exam')) NOT NULL,
  value REAL NOT NULL,
  occurred_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY(student_id) REFERENCES students(id)
);

/* Reminders & Quotes & Chat */
CREATE TABLE IF NOT EXISTS teacher_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL,
  submission_type TEXT CHECK(submission_type IN ('note','plan')) NOT NULL,
  submitted_at TEXT DEFAULT (datetime('now')),
  week TEXT
);
CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quote TEXT NOT NULL, author TEXT
);
CREATE TABLE IF NOT EXISTS chats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT, created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL,
  role TEXT CHECK(role IN ('system','user','assistant')) NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY(chat_id) REFERENCES chats(id) ON DELETE CASCADE
);
`);

/* Seed admin if missing (no demo teacher here) */
const count = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
if(count===0){
  db.prepare('INSERT INTO users(email,password_hash,role,full_name) VALUES (?,?,?,?)')
    .run('admin@school.test','$2a$10$T9R3dFAM3wRk2FhI2xnXQeXH3ZrY4l1S5uXh4pQnQe2tZ3yfd5m9W','admin','System Admin');
  db.prepare('INSERT INTO quotes(quote,author) VALUES (?,?)')
    .run('Education is the most powerful weapon which you can use to change the world.','Nelson Mandela');
}
export default db;
