-- ============================================================================
-- منيو الأمير للتجارة والتوزيع — Supabase Hardened Schema + Strict RLS
-- نفّذ هذا الملف مرة واحدة في Supabase -> SQL Editor
-- بعد إضافة حساب الأدمن من Authentication -> Users، نفّذ السطر الأخير لإضافته في جدول admins
-- ============================================================================

-- 1. جدول الأدمنز (بدل الاعتماد على authenticated لوحدها)
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admins where user_id = auth.uid()
  );
$$;

-- 2. جدول الأقسام
create table if not exists public.categories (
  id text primary key,
  name text not null,
  icon text default '📦',
  sort_order int default 0
);

-- 3. جدول الأصناف
create table if not exists public.items (
  id text primary key,
  category_id text not null references public.categories(id) on update cascade,
  brand text not null,
  name text not null,
  price numeric(10, 2) not null check (price >= 0),
  variants jsonb not null default '[]'::jsonb,
  image text default '',
  available boolean not null default true,
  is_featured boolean not null default false,
  is_archived boolean not null default false,
  updated_at timestamptz not null default now()
);

-- 4. جدول الطلبات (مع قيود ضد الـ Spam)
create table if not exists public.orders (
  id bigint generated always as identity primary key,
  customer_name text check (char_length(coalesce(customer_name, '')) <= 120),
  notes text check (char_length(coalesce(notes, '')) <= 300),
  whatsapp_target text check (char_length(coalesce(whatsapp_target, '')) <= 30),
  source text default 'web',
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 80),
  total_price numeric(10, 2) not null check (total_price >= 0),
  created_at timestamptz not null default now()
);

-- Rate limit trigger ضد إغراق جدول الطلبات (بحد أقصى 15 طلب في الدقيقة)
create or replace function public.orders_throttle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (
    select count(*) from public.orders
    where created_at > now() - interval '1 minute'
  ) > 15 then
    raise exception 'rate_limited';
  end if;
  return new;
end;
$$;

drop trigger if exists orders_throttle on public.orders;
create trigger orders_throttle
  before insert on public.orders
  for each row execute function public.orders_throttle();

-- 5. إعدادات المحل الكاملة (الاسم، الوصف، العنوان، أرقام الواتساب، السوشيال، اللوجو، تاريخ التحديث)
create table if not exists public.store_settings (
  id int primary key default 1 check (id = 1),
  name text not null default 'الأمير للتجارة والتوزيع',
  bio text default 'لبيع مستلزمات المطاعم — صوصات، أجبان، خامات، ولحوم مصنعة — جملة وقطاعي',
  address text default 'عمارة 322 منطقة (أ) تقاطع آخر شارع الثروة المعدنية مع شارع الضغط - البوابة الأولى - حدائق الأهرام - الجيزة',
  maps_url text default 'https://maps.app.goo.gl/GYQ4i8Jr8ha39gHcA',
  phone text default '01200478606',
  facebook_url text default 'https://www.facebook.com/profile.php?id=100063768893614',
  instagram_url text default 'https://www.instagram.com/alamirtrade2',
  logo text default 'assets/images/fb/logo.jpg',
  whatsapp_numbers jsonb not null default '[{"label":"واتساب الطلبات 1 (01200478606)","number":"201200478606"},{"label":"واتساب الطلبات 2 (01272826200)","number":"201272826200"}]'::jsonb,
  show_bestsellers boolean not null default true,
  bestsellers_title text not null default '🔥 الأكثر مبيعاً وعروض الأمير',
  price_list_date text not null default '2026-04-01',
  updated_at timestamptz not null default now()
);

insert into public.store_settings (id, name, price_list_date)
values (1, 'الأمير للتجارة والتوزيع', '2026-04-01')
on conflict (id) do nothing;

-- 6. RPC للتعديل الجماعي للأسعار في Transaction واحدة آمنة (للأدمن فقط)
create or replace function public.bulk_adjust_prices(target_brand text, pct numeric)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected_count int;
begin
  if not public.is_admin() then
    raise exception 'unauthorized';
  end if;

  update public.items
  set price = greatest(0, round(price * (1 + pct / 100.0))),
      updated_at = now()
  where is_archived = false
    and (target_brand = 'all' or brand = target_brand);

  get diagnostics affected_count = row_count;

  update public.store_settings
  set price_list_date = to_char(now(), 'YYYY-MM-DD'),
      updated_at = now()
  where id = 1;

  return affected_count;
end;
$$;

-- ============================================================================
-- تفعيل Row Level Security (RLS) الصارم
-- مهم جداً: من Authentication -> Settings اقفل:
--   1) Allow new users to sign up
--   2) Allow anonymous sign-ins
-- ============================================================================

alter table public.admins enable row level security;
alter table public.categories enable row level security;
alter table public.items enable row level security;
alter table public.orders enable row level security;
alter table public.store_settings enable row level security;

-- admins: لا أحد يقرأ أو يعدل إلا الأدمن نفسه
create policy "Admin read self"
  on public.admins for select
  using (user_id = auth.uid());

-- الزوار يقروا فقط الأقسام والأصناف غير المؤرشفة وإعدادات المحل
create policy "Public read categories"
  on public.categories for select using (true);

create policy "Public read active items"
  on public.items for select using (is_archived = false);

create policy "Public read store_settings"
  on public.store_settings for select using (true);

-- الزوار يقدروا يسجلوا طلب جديد فقط (بدون SELECT)
create policy "Public insert orders"
  on public.orders for insert with check (true);

-- الأدمن المسجل في جدول admins فقط يقدر يعدل أو يقرأ الطلبات
create policy "Admin full access categories"
  on public.categories for all
  using (public.is_admin())
  with check (public.is_admin());

create policy "Admin full access items"
  on public.items for all
  using (public.is_admin())
  with check (public.is_admin());

create policy "Admin read orders"
  on public.orders for select
  using (public.is_admin());

create policy "Admin update store_settings"
  on public.store_settings for all
  using (public.is_admin())
  with check (public.is_admin());

-- صلاحيات الأدوار (RLS لا يزال هو الحارس الفعلي عبر is_admin())
grant usage on schema public to anon, authenticated;
grant select on public.categories, public.items, public.store_settings to anon, authenticated;
grant insert on public.orders to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;
grant select on public.admins, public.orders to authenticated;
grant insert, update, delete on public.categories, public.items, public.store_settings to authenticated;
grant execute on function public.bulk_adjust_prices(text, numeric) to authenticated;

-- ============================================================================
-- Storage Bucket للصور (menu-images) بحد أقصى 1 ميجا وصيغ صور فقط
-- ============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('menu-images', 'menu-images', true, 1048576, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Public read menu images"
  on storage.objects for select
  using (bucket_id = 'menu-images');

create policy "Admin upload menu images"
  on storage.objects for insert
  with check (bucket_id = 'menu-images' and public.is_admin());

create policy "Admin update menu images"
  on storage.objects for update
  using (bucket_id = 'menu-images' and public.is_admin());

create policy "Admin delete menu images"
  on storage.objects for delete
  using (bucket_id = 'menu-images' and public.is_admin());

-- ============================================================================
-- خطوة أخيرة بعد إنشاء حساب الأدمن في Authentication -> Users:
-- استبدل UUID_HERE بـ User UID بتاع الأدمن وشغّل السطر ده:
-- insert into public.admins (user_id) values ('UUID_HERE');
-- ============================================================================
