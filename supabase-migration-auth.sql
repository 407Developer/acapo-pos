-- Migration: Auth, Users, Roles, PIN Approval System

-- 1. User profiles (extends Supabase auth.users)
CREATE TABLE IF NOT EXISTS user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'cashier')),
  pin_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Approval requests
CREATE TABLE IF NOT EXISTS approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by UUID REFERENCES user_profiles(id),
  approved_by UUID REFERENCES user_profiles(id),
  type TEXT CHECK (type IN ('expense', 'withdrawal', 'transfer')),
  amount NUMERIC(12,2) NOT NULL,
  source_account TEXT,
  description TEXT,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
  pin_attempts INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

-- 3. Enable RLS
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow anon full access" ON user_profiles;
DROP POLICY IF EXISTS "Allow anon full access" ON approval_requests;

CREATE POLICY "Allow anon full access" ON user_profiles FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow anon full access" ON approval_requests FOR ALL USING (true) WITH CHECK (true);

-- 4. Create an admin user profile (for initial setup)
-- The PIN '1234' hashed with bcrypt
-- Run this after creating the first auth user via the app
-- INSERT INTO user_profiles (id, full_name, role, pin_hash)
-- VALUES ('<auth-user-uuid>', 'Jobon Admin', 'admin', '<bcrypt-hash-of-1234>');
