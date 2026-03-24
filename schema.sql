-- ═══════════════════════════════════════════════
-- FREEFORM SUPABASE POSTGRESQL SCHEMA
-- Paste this into your Supabase SQL Editor
-- ═══════════════════════════════════════════════

-- 1. Users Table
CREATE TABLE public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  gender TEXT CHECK (gender IN ('M', 'F', 'NB')),
  lat FLOAT,
  lng FLOAT,
  custom_location TEXT,
  session_token TEXT,
  socket_id TEXT,
  active BOOLEAN DEFAULT TRUE,
  is_premium BOOLEAN DEFAULT FALSE,
  is_incognito BOOLEAN DEFAULT FALSE,
  is_verified BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 2. Profiles Table (Per Mode)
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('dating', 'bff', 'intimacy')),
  bio TEXT,
  trust_score FLOAT DEFAULT 5.0,
  tags JSONB DEFAULT '[]'::jsonb,
  badges JSONB DEFAULT '[]'::jsonb,
  prompts JSONB DEFAULT '[]'::jsonb,
  primary_question TEXT,
  avatar_emoji TEXT DEFAULT '🧑',
  color_gradient TEXT DEFAULT 'linear-gradient(135deg, #1e293b, #0f172a)',
  UNIQUE(user_id, mode)
);

-- 3. Swipes Table
CREATE TABLE public.swipes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  target_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('like', 'pass', 'superlike')),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE(actor_id, target_id, mode)
);

-- 4. Connections (Matches) Table
CREATE TABLE public.connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user1_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  user2_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL,
  is_messaging_locked BOOLEAN DEFAULT FALSE,
  first_move_by UUID REFERENCES public.users(id),
  match_timestamp TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  match_status TEXT DEFAULT 'active' CHECK (match_status IN ('active', 'expired', 'unmatched')),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE(LEAST(user1_id, user2_id), GREATEST(user1_id, user2_id), mode)
);

-- ═══════════════════════════════════════════════
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ═══════════════════════════════════════════════
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.swipes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connections ENABLE ROW LEVEL SECURITY;

-- 1. Users can only view active, non-incognito users, or themselves.
CREATE POLICY "View public active users" ON public.users FOR SELECT
  USING (active = TRUE AND is_incognito = FALSE OR id = auth.uid());

-- 2. Profiles are viewable based on mode logic via RPC primarily, but basic select:
CREATE POLICY "View public profiles" ON public.profiles FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.users WHERE users.id = profiles.user_id AND users.is_incognito = FALSE));

-- 3. Swipes are completely private to the actor or target
CREATE POLICY "Manage own swipes" ON public.swipes FOR ALL
  USING (actor_id = auth.uid() OR target_id = auth.uid());

-- 4. Connections are visible only to the two participants
CREATE POLICY "View own matches" ON public.connections FOR SELECT
  USING (user1_id = auth.uid() OR user2_id = auth.uid());
