const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const dbPath = path.resolve(__dirname, 'freeform.sqlite');
const db = new sqlite3.Database(dbPath);

function initDb() {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      db.run(`CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        phone TEXT UNIQUE,
        name TEXT,
        bio TEXT,
        trust REAL,
        gender TEXT,
        is_premium INTEGER DEFAULT 0,
        is_incognito INTEGER DEFAULT 0,
        is_verified INTEGER DEFAULT 0,
        custom_location TEXT
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS profiles (
        user_id TEXT,
        mode TEXT,
        color TEXT,
        emoji TEXT,
        dist TEXT,
        tags TEXT,
        active INTEGER,
        prompts TEXT,
        badges TEXT,
        primary_question TEXT,
        PRIMARY KEY (user_id, mode),
        FOREIGN KEY (user_id) REFERENCES users (id)
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS swipes (
        swiper_id TEXT,
        target_id TEXT,
        mode TEXT,
        action TEXT,
        PRIMARY KEY (swiper_id, target_id, mode)
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS connections (
        id TEXT PRIMARY KEY,
        user_a TEXT,
        user_b TEXT,
        mode TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        match_timestamp INTEGER,
        match_status TEXT DEFAULT 'active',
        is_messaging_locked INTEGER DEFAULT 0,
        first_move_by TEXT
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        connection_id TEXT,
        sender_id TEXT,
        text TEXT,
        time TEXT,
        FOREIGN KEY (connection_id) REFERENCES connections (id)
      )`);

      db.get(`SELECT count(*) as count FROM users`, (err, row) => {
        if (!err && row.count === 0) seedData();
        resolve();
      });
    });
  });
}

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) { if (err) return reject(err); resolve(this); });
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => { if (err) return reject(err); resolve(row); });
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => { if (err) return reject(err); resolve(rows); });
  });
}

const seedData = async () => {
  console.log("Seeding Bumble test records...");
  const MOCK_PEOPLE = {
    bff: [
      { id: 'b1', name: 'Aria Patel', gender: 'F', premium: 1, verified: 1, emoji: 'A', color: 'linear-gradient(135deg,#0d9488,#14b8a6)', dist: '0.4km', active: 1, trust: 8.9, bio: 'Loves hiking, coffee debates.', tags: ['Hiking','Coffee'], badges: ['☕','🐕'], prompts: [{q:'We will get along if', a:'You love board games'}], pq: null },
      { id: 'b2', name: 'Leo Chen', gender: 'M', premium: 0, verified: 0, emoji: 'L', color: 'linear-gradient(135deg,#0d9488,#2dd4bf)', dist: '1.1km', active: 1, trust: 7.6, bio: 'Software dev by day, jazz musician by night.', tags: ['Music','Tech'], badges: ['🎸','🍕'], prompts: [], pq: null }
    ],
    dating: [
      { id: 'd1', name: 'Jordan Blake', gender: 'M', premium: 0, verified: 1, emoji: 'J', color: 'linear-gradient(135deg,#eab308,#facc15)', dist: '1.2km', active: 1, trust: 9.2, bio: 'Surfer and creative director.', tags: ['Surfing'], badges: ['🏄','🍻'], prompts: [{q:'My secret talent is', a:'Cooking Italian food'}], pq: null },
      { id: 'd2', name: 'Mia Torres', gender: 'F', premium: 1, verified: 1, emoji: 'M', color: 'linear-gradient(135deg,#ca8a04,#eab308)', dist: '0.7km', active: 1, trust: 8.5, bio: 'Vet student.', tags: ['Animals'], badges: ['🐈','🍷'], prompts: [{q:'A non-negotiable is', a:'Liking dogs!'}], pq: 'What is your perfect Sunday morning?' }
    ],
    intimacy: [
      { id: 'i1', name: 'Cassidy Moon', gender: 'F', premium: 0, verified: 1, emoji: 'C', color: 'linear-gradient(135deg,#f97316,#ef4444)', dist: '0.6km', active: 1, trust: 9.5, bio: 'Looking for a genuine, mature connection.', tags: ['Connection','Honesty'], badges: ['🍷'], prompts: [], pq: null },
      { id: 'i2', name: 'River Rhodes', gender: 'M', premium: 1, verified: 1, emoji: 'R', color: 'linear-gradient(135deg,#ef4444,#dc2626)', dist: '1.4km', active: 1, trust: 8.8, bio: 'Slow mornings, deep conversations.', tags: ['Depth','Nature'], badges: ['🌿'], prompts: [], pq: null }
    ]
  };

  for(let mode of Object.keys(MOCK_PEOPLE)) {
    for(let p of MOCK_PEOPLE[mode]) {
      await run(`INSERT OR IGNORE INTO users (id, phone, name, bio, trust, gender, is_premium, is_verified) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, 
        [p.id, `555${p.id}`, p.name, p.bio, p.trust, p.gender, p.premium, p.verified]);

      await run(`INSERT OR IGNORE INTO profiles (user_id, mode, color, emoji, dist, tags, active, prompts, badges, primary_question) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [p.id, mode, p.color, p.emoji, p.dist, JSON.stringify(p.tags), p.active, JSON.stringify(p.prompts), JSON.stringify(p.badges), p.pq]);
    }
  }
  console.log("Seeding complete.");
}

module.exports = { db, initDb, run, get, all };
