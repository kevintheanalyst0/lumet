// Public by design: the publishable key only works together with Supabase Auth and row level security
// (a user can only read and write their own row). Never put a service_role / secret key here (ADR-0005).
export const SUPABASE_URL = 'https://ubnbhzmvhdevvvqofgku.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_aQFGYbMoZxlGyqqr1Kh2_g__PUK1KRn';
