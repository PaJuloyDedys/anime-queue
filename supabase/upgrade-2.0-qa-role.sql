-- Tsuzuki 2.0: adds the 'qa' role (test account for the admin panel tools).
-- Run once in Supabase → SQL Editor. Safe to run again.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'qa', 'user'));
