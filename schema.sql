-- 食事ログ：テーブル作成と RLS（何度実行しても大丈夫です）

-- 食事の記録（栄養は「食べた量ぶん」の値）
create table if not exists public.meal_logs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  eaten_on   date not null,
  name       text not null,
  unit       text not null,
  amount     numeric not null check (amount > 0),
  kcal       numeric not null default 0 check (kcal >= 0),
  protein    numeric not null default 0 check (protein >= 0),
  fat        numeric not null default 0 check (fat >= 0),
  carbs      numeric not null default 0 check (carbs >= 0),
  created_at timestamptz not null default now()
);

-- マイメニュー（栄養は「1個・1人前・100g などあたり」の値、amount はいつもの量）
create table if not exists public.my_menus (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null,
  unit       text not null,
  amount     numeric not null check (amount > 0),
  kcal       numeric not null default 0 check (kcal >= 0),
  protein    numeric not null default 0 check (protein >= 0),
  fat        numeric not null default 0 check (fat >= 0),
  carbs      numeric not null default 0 check (carbs >= 0),
  created_at timestamptz not null default now()
);

-- 朝・昼・夜・間食の区分（前に作った表にも追加されます）
alter table public.meal_logs add column if not exists meal text
  check (meal in ('朝', '昼', '夜', '間食'));

create index if not exists meal_logs_user_date_idx
  on public.meal_logs (user_id, eaten_on);
create unique index if not exists my_menus_unique_idx
  on public.my_menus (user_id, name, unit, amount);

-- ログインした本人のデータだけ読み書きできるようにする
alter table public.meal_logs enable row level security;
alter table public.my_menus  enable row level security;

drop policy if exists "own meal_logs" on public.meal_logs;
create policy "own meal_logs" on public.meal_logs
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own my_menus" on public.my_menus;
create policy "own my_menus" on public.my_menus
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on public.meal_logs, public.my_menus from anon;
grant select, insert, update, delete on public.meal_logs, public.my_menus to authenticated;

-- 変更をすぐアプリに反映する
notify pgrst, 'reload schema';
