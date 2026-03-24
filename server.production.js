/**
 * ═══════════════════════════════════════════════
 * FREEFORM PRODUCTION SERVER (SUPABASE + FIREBASE + STRIPE)
 * ═══════════════════════════════════════════════
 * This file replaces server.js for production environments.
 * It integrates with Cloud PostgreSQL, Firebase Auth, and Stripe.
 *
 * Make sure to fill out your .env file before running!
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');
const admin = require('firebase-admin');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const http = require('http');
const { Server } = require('socket.io');

const app = express();
app.use(cors());
app.use(express.json());

// 1. Initialize Supabase
const supabaseUrl = process.env.SUPABASE_URL || 'YOUR_SUPABASE_URL';
const supabaseKey = process.env.SUPABASE_ANON_KEY || 'YOUR_SUPABASE_KEY';
const supabase = createClient(supabaseUrl, supabaseKey);

// 2. Initialize Firebase Admin
try {
  const serviceAccount = require(process.env.FIREBASE_SERVICE_ACCOUNT_PATH || './firebase-adminsdk.json');
  admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  console.log('Firebase Admin initialized.');
} catch (err) {
  console.warn('⚠️ Firebase Admin SDK not found. Auth will fail unless configured.');
}

// ─────────────────────────────────────────────
// AUTHENTICATION MIDDLEWARE
// ─────────────────────────────────────────────
async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
  const token = authHeader.split(' ')[1];
  try {
    const decodedToken = await admin.auth().verifyIdToken(token);
    req.user = decodedToken; // contains .uid, .phone_number
    next();
  } catch (error) {
    return res.status(403).json({ error: 'Invalid Firebase token' });
  }
}

// ─────────────────────────────────────────────
// API ENDPOINTS (Supabase Equivalents)
// ─────────────────────────────────────────────

// Login / Sync User (Called after Firebase login on frontend)
app.post('/api/login', requireAuth, async (req, res) => {
  const phone = req.user.phone_number;
  // Upsert user into Supabase based on Firebase phone number
  const { data: user, error } = await supabase
    .from('users')
    .upsert({ phone: phone, name: req.body.name || 'New User' }, { onConflict: 'phone' })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json({ success: true, user });
});

app.get('/api/me', requireAuth, async (req, res) => {
  // Fetch user by matching auth.uid() or phone
  const { data: user } = await supabase.from('users').select('*').eq('phone', req.user.phone_number).single();
  if (!user) return res.status(404).json({ error: 'User not found' });
  
  const { data: profiles } = await supabase.from('profiles').select('*').eq('user_id', user.id);
  res.json({ ...user, profiles });
});

// Update Profile
app.put('/api/me', requireAuth, async (req, res) => {
  const { name, bio, custom_location } = req.body;
  const { data: user } = await supabase.from('users').update({ name, custom_location }).eq('phone', req.user.phone_number).select().single();
  res.json({ success: true, user });
});

// Feed Discovery
app.get('/api/feed', requireAuth, async (req, res) => {
  const mode = req.query.mode || 'dating';
  // Use Supabase RPC (Stored Procedure) to fetch feed based on complex logic (e.g. not swiped yet)
  // For MVP, just fetching all profiles in the mode not matching current user
  const { data: users } = await supabase.from('users')
    .select('*, profiles(*)')
    .neq('phone', req.user.phone_number)
    .limit(20);
  
  res.json(users || []);
});

// Swiping Logic
app.post('/api/swipe', requireAuth, async (req, res) => {
  const { targetId, mode, action } = req.body;
  const { data: me } = await supabase.from('users').select('id').eq('phone', req.user.phone_number).single();
  
  // Insert Swipe
  await supabase.from('swipes').upsert({ actor_id: me.id, target_id: targetId, mode, action });
  
  // Check for Match
  if (action === 'like') {
    const { data: reverseLike } = await supabase.from('swipes')
      .select('id').eq('actor_id', targetId).eq('target_id', me.id).eq('mode', mode).eq('action', 'like').single();
      
    if (reverseLike) {
      // Create Connection
      const { data: conn } = await supabase.from('connections').insert({
        user1_id: Math.min(me.id, targetId),
        user2_id: Math.max(me.id, targetId),
        mode,
        is_messaging_locked: mode === 'dating' ? true : false, // Needs complex gender logic from db
      }).select().single();
      
      return res.json({ match: true, connectionId: conn.id });
    }
  }
  res.json({ match: false });
});

// ─────────────────────────────────────────────
// MONETIZATION (Stripe Webhooks & Checkout)
// ─────────────────────────────────────────────
app.post('/api/checkout', requireAuth, async (req, res) => {
  const { data: user } = await supabase.from('users').select('id').eq('phone', req.user.phone_number).single();
  try {
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [{ price_data: { currency: 'usd', product_data: { name: 'Freeform Premium (Beeline access)' }, unit_amount: 999 }, quantity: 1 }],
      mode: 'payment',
      success_url: `http://localhost:49702?payment=success`,
      cancel_url: `http://localhost:49702?payment=canceled`,
      client_reference_id: user.id
    });
    res.json({ url: session.url });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Stripe Webhook Receiver
app.post('/api/webhook', express.raw({type: 'application/json'}), async (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }
  
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const userId = session.client_reference_id;
    // Upgrade user to Premium in Supabase!
    await supabase.from('users').update({ is_premium: true }).eq('id', userId);
    console.log(`User ${userId} upgraded to Premium!`);
  }
  res.json({received: true});
});

// ─────────────────────────────────────────────
// SOCKET.IO (Real-Time Chat)
// ─────────────────────────────────────────────
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

io.on('connection', (socket) => {
  console.log('Production Socket Connected:', socket.id);
  socket.on('join_room', (data) => { socket.join(`conn_${data.connectionId}`); });
  socket.on('send_message', async (data) => {
    // In production, save to Supabase "messages" table, then broadcast
    io.to(`conn_${data.connectionId}`).emit('receive_message', { ...data, time: new Date().toLocaleTimeString() });
  });
});

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
  console.log(`🚀 Freeform Production Server running on port ${PORT}`);
});
