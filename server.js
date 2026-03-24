require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const jwt = require('jsonwebtoken');

const { initDb, run, get, all } = require('./db');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PORT = 49702; // New port for backend
const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-freeform-key';

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../freeform-app')));

// Authentication Middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.sendStatus(401);

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.sendStatus(403);
    req.user = user;
    next();
  });
};

// --- AUTH API ---
app.post('/api/auth/otp', (req, res) => {
  const { phone } = req.body;
  if (!phone) return res.status(400).json({ error: 'Phone required' });
  res.json({ success: true, message: 'OTP sent' });
});

app.post('/api/auth/verify', async (req, res) => {
  const { phone, code, name, bio, mode, color, emoji, gender } = req.body;
  if (code !== '123456') return res.status(401).json({ error: 'Invalid OTP' });

  try {
    let user = await get(`SELECT * FROM users WHERE phone = ?`, [phone]);
    let isNew = false;
    
    if (!user) {
      const id = 'u_' + Date.now();
      await run(`INSERT INTO users (id, phone, name, bio, trust, gender, is_premium, is_verified, custom_location) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, 
        [id, phone, name || 'New User', bio || 'Just joined.', 7.2, gender || 'F', 0, 0, null]);
      
      await run(`INSERT INTO profiles (user_id, mode, color, emoji, dist, tags, active, prompts, badges, primary_question) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, mode || 'bff', color || 'linear-gradient(135deg,#6366f1,#8b5cf6)', emoji || '😊', '0.1km', JSON.stringify(['New']), 1, '[]', '[]', null]);
        
      user = { id, name };
      isNew = true;
    }

    const token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ token, user, isNew });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/me', authenticateToken, async (req, res) => {
  const user = await get(`SELECT * FROM users WHERE id = ?`, [req.user.id]);
  const profiles = await all(`SELECT * FROM profiles WHERE user_id = ?`, [req.user.id]);
  res.json({ user, profiles });
});

app.put('/api/me', authenticateToken, async (req, res) => {
  const { name, bio } = req.body;
  try {
    await run(`UPDATE users SET name = ?, bio = ? WHERE id = ?`, [name, bio, req.user.id]);
    res.json({ success: true });
  } catch(err) {
    res.status(500).json({ error: err.message });
  }
});

// --- FEED API ---
app.get('/api/feed', authenticateToken, async (req, res) => {
  const mode = req.query.mode || 'bff';
  try {
    const query = `
      SELECT u.id, u.name, u.bio, u.trust, u.gender, u.is_verified, 
             p.color, p.emoji, p.dist, p.tags, p.active, p.prompts, p.badges, p.primary_question
      FROM profiles p
      JOIN users u ON u.id = p.user_id
      WHERE p.mode = ? 
        AND p.user_id != ? 
        AND p.user_id NOT IN (
          SELECT target_id FROM swipes WHERE swiper_id = ? AND mode = ?
        )
      LIMIT 20
    `;
    const candidates = await all(query, [mode, req.user.id, req.user.id, mode]);
    
    candidates.forEach(c => {
      try { c.tags = JSON.parse(c.tags); } catch(e){ c.tags = []; }
      try { c.badges = JSON.parse(c.badges); } catch(e){ c.badges = []; }
      try { c.prompts = JSON.parse(c.prompts); } catch(e){ c.prompts = []; }
    });

    res.json(candidates);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- SWIPE API ---
app.post('/api/swipe', authenticateToken, async (req, res) => {
  const { targetId, mode, action } = req.body; 
  const myId = req.user.id;
  try {
    await run(`INSERT OR REPLACE INTO swipes (swiper_id, target_id, mode, action) VALUES (?, ?, ?, ?)`,
      [myId, targetId, mode, action]);

    if(action === 'like') {
      const reciprocal = await get(`SELECT * FROM swipes WHERE swiper_id = ? AND target_id = ? AND mode = ? AND action = 'like'`,
        [targetId, myId, mode]);
      
      if (reciprocal) {
        // MATCH! Bumble Women-First logic:
        const myUser = await get(`SELECT gender FROM users WHERE id = ?`, [myId]);
        const targetUser = await get(`SELECT gender FROM users WHERE id = ?`, [targetId]);
        
        let locked = 0;
        let firstMoveBy = null;
        if (mode === 'dating') {
          // If heterosexual, woman must make first move
          if (myUser.gender === 'F' && targetUser.gender === 'M') { locked = 1; firstMoveBy = myId; }
          else if (myUser.gender === 'M' && targetUser.gender === 'F') { locked = 1; firstMoveBy = targetId; }
        }

        const connId = 'conn_' + Math.min(myId < targetId ? myId : targetId) + '_' + Math.max(myId > targetId ? myId : targetId) + '_' + mode;
        const now = Date.now();
        
        await run(`INSERT OR IGNORE INTO connections (id, user_a, user_b, mode, match_timestamp, match_status, is_messaging_locked, first_move_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [connId, myId, targetId, mode, now, 'active', locked, firstMoveBy]);
        
        return res.json({ match: true, connectionId: connId });
      }
    }
    res.json({ match: false });
  } catch(err) {
    res.status(500).json({ error: err.message });
  }
});

// --- MATCHES API ---
app.get('/api/matches', authenticateToken, async (req, res) => {
  const myId = req.user.id;
  try {
    const conns = await all(`
      SELECT c.id as connection_id, c.mode, c.match_timestamp, c.match_status, c.is_messaging_locked, c.first_move_by,
             u.id, u.name, u.gender, p.color, p.emoji, p.dist, p.active, p.primary_question
      FROM connections c
      JOIN users u ON (u.id = c.user_a OR u.id = c.user_b) AND u.id != ?
      JOIN profiles p ON p.user_id = u.id AND p.mode = c.mode
      WHERE (c.user_a = ? OR c.user_b = ?) AND c.match_status = 'active'
    `, [myId, myId, myId]);
    res.json(conns);
  } catch(err) {
    res.status(500).json({ error: err.message });
  }
});

// --- MESSAGES API ---
app.get('/api/messages/:connId', authenticateToken, async (req, res) => {
  try {
    const msgs = await all(`SELECT * FROM messages WHERE connection_id = ? ORDER BY id ASC`, [req.params.connId]);
    res.json(msgs);
  } catch(err) {
    res.status(500).json({ error: err.message });
  }
});

// --- BEELINE (Likelist) API ---
app.get('/api/beeline', authenticateToken, async (req, res) => {
  const mode = req.query.mode || 'bff';
  try {
    // Who liked me but I haven't liked back?
    const query = `
      SELECT u.id, u.name, u.gender, p.color, p.emoji 
      FROM swipes s
      JOIN users u ON u.id = s.swiper_id
      JOIN profiles p ON p.user_id = u.id
      WHERE s.target_id = ? AND s.mode = ? AND s.action = 'like'
        AND s.swiper_id NOT IN (SELECT target_id FROM swipes WHERE swiper_id = ? AND mode = ?)
    `;
    const likers = await all(query, [req.user.id, mode, req.user.id, mode]);
    
    const me = await get(`SELECT is_premium FROM users WHERE id = ?`, [req.user.id]);
    if (!me.is_premium) {
      likers.forEach(l => {
        l.name = 'Blurred User';
        l.color = '#cccccc';
        l.emoji = '👤';
      });
    }
    res.json({ likers, premium: me.is_premium });
  } catch(err) {
    res.status(500).json({ error: err.message });
  }
});

// --- SOCKET.IO REALTIME CHAT ---
io.use((socket, next) => {
  const token = socket.handshake.auth.token;
  if (!token) return next(new Error('Authentication error'));
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return next(new Error('Authentication error'));
    socket.user = user;
    next();
  });
});

io.on('connection', (socket) => {
  socket.on('join_rooms', async () => {
    const conns = await all(`SELECT id FROM connections WHERE user_a = ? OR user_b = ?`, [socket.user.id, socket.user.id]);
    conns.forEach(c => socket.join(c.id));
  });

  socket.on('send_message', async (data) => {
    const { connectionId, text } = data;
    
    // Check Bumble Lock
    const conn = await get(`SELECT * FROM connections WHERE id = ?`, [connectionId]);
    if (conn.match_status === 'expired') return; // Cannot send to expired match
    
    if (conn.is_messaging_locked === 1) {
      if (socket.user.id !== conn.first_move_by) {
        // Not allowed to send first message!
        socket.emit('chat_error', { message: 'Only she can make the first move!' });
        return; 
      }
      // Allowed! Unlock for both now.
      await run(`UPDATE connections SET is_messaging_locked = 0 WHERE id = ?`, [connectionId]);
      io.to(connectionId).emit('chat_unlocked', { connectionId });
    }

    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    await run(`INSERT INTO messages (connection_id, sender_id, text, time) VALUES (?, ?, ?, ?)`, 
      [connectionId, socket.user.id, text, time]);
    
    io.to(connectionId).emit('receive_message', {
      connectionId,
      senderId: socket.user.id,
      text,
      time
    });
  });
});

// --- CRON: BUMBLE 24HR MATCH EXPIRY ---
setInterval(async () => {
  try {
    const expiredMs = Date.now() - (24 * 60 * 60 * 1000); // 24 hours ago
    await run(`UPDATE connections SET match_status = 'expired' WHERE match_status = 'active' AND match_timestamp < ?`, [expiredMs]);
  } catch(e) { console.error('Cron error', e); }
}, 60000); // Check every minute

// Start Server
initDb().then(() => {
  server.listen(PORT, () => {
    console.log(`Freeform backend running on http://localhost:${PORT}`);
  });
}).catch(console.error);
