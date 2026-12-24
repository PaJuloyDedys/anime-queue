-- Tsuzuki 3.1: are_friends() is no longer callable without signing in.
-- It was missing from the 2.2 revoke list, so anyone with the public key could ask whether two
-- user ids are friends. Signed-in users keep it: the "recommend to friends" policy needs it.
-- Run once in Supabase → SQL Editor; safe to run again.

revoke execute on function public.are_friends(uuid, uuid) from anon, public;
grant execute on function public.are_friends(uuid, uuid) to authenticated;
