# Security policy

Tsuzuki keeps people's watch lists, notes and friend lists in Supabase. Every table is
protected by row-level security, and the only key in the code is the publishable one.

If you find a way to read or change another user's data, to give yourself the `admin` or
`qa` role, to upload a release, or to make the extension run code it shouldn't, please
**don't open a public issue**. Report it privately through
[GitHub's private vulnerability reporting](../../security/advisories/new) instead.

Please include the steps to reproduce and what you could access. You'll get an answer
within a few days, and the fix ships as a new release.

Only the latest release is supported.
