-- Daybloom Planner — Versioned Supabase Schema & Row-Level Security
-- Free Plan compatible (Postgres + Auth + Private Storage `goal-photos`)
-- Run via Supabase SQL Editor or `supabase db push`.

create extension if not exists pgcrypto;

-- 1. Planner profile & preferences (1 row per authenticated user)
create table if not exists public.planner_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Sai',
  theme text not null default 'cream',
  scene text not null default 'pond',
  daylight boolean not null default false,
  budget numeric not null default 0,
  week_mode text not null default 'compact',
  week_mode_chosen boolean not null default false,
  snap15 boolean not null default true,
  vision_mode text not null default 'goals',
  breath_quote text not null default '',
  active_book_id text not null default '',
  forecast jsonb not null default '{"minutes":30,"pages":15}'::jsonb,
  tracker_config jsonb not null default '{}'::jsonb,
  timer_prefs jsonb not null default '{"focus":25,"short":5,"long":15,"breathMinutes":1}'::jsonb,
  audio_prefs jsonb not null default '{"masterMute":false,"chimeEnabled":true,"sfxEnabled":true,"ambienceEnabled":false,"volume":0.65}'::jsonb,
  field_revs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  revision bigint not null default 1
);

-- 2. Tasks
create table if not exists public.tasks (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  day text not null default '',
  title text not null,
  done boolean not null default false,
  time text not null default '',
  minutes int not null default 30,
  priority text not null default '',
  field_revs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision bigint not null default 1,
  primary key (user_id, id)
);

-- 3. Custom Habits
create table if not exists public.habits (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  title text not null,
  icon text not null default 'sparkles',
  color text not null default '',
  flower int,
  hidden boolean not null default false,
  archived boolean not null default false,
  field_revs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision bigint not null default 1,
  primary key (user_id, id)
);

-- 4. Habit Daily Check-ins (unique per user + habit + calendar day)
create table if not exists public.habit_checkins (
  user_id uuid not null references auth.users(id) on delete cascade,
  habit_id text not null,
  day text not null,
  completed boolean not null default true,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision bigint not null default 1,
  primary key (user_id, habit_id, day)
);

-- 5. Daily Logs
create table if not exists public.daily_logs (
  user_id uuid not null references auth.users(id) on delete cascade,
  day text not null,
  water int not null default 0,
  water_goal int,
  sleep numeric,
  mood int,
  tags jsonb not null default '[]'::jsonb,
  note text not null default '',
  breath int not null default 0,
  pomodoros int not null default 0,
  cat_pets int not null default 0,
  field_revs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision bigint not null default 1,
  primary key (user_id, day)
);

-- 6. Idempotent Completed Focus Sessions
create table if not exists public.completed_pomodoros (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id text not null,
  started_day text not null,
  mode text not null default 'focus',
  minutes int not null default 25,
  task_id text not null default '',
  completed_at bigint not null default 0,
  deleted_at timestamptz,
  revision bigint not null default 1,
  primary key (user_id, session_id)
);

-- 7. Bookshelf
create table if not exists public.books (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  title text not null,
  author text not null default '',
  total int not null default 250,
  page int not null default 0,
  color int not null default 0,
  rating int not null default 0,
  note text not null default '',
  updated_at_ms bigint not null default 0,
  field_revs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision bigint not null default 1,
  primary key (user_id, id)
);

-- 8. Expenses
create table if not exists public.expenses (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  title text not null,
  amount numeric not null default 0,
  currency text not null default 'INR',
  day text not null,
  field_revs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision bigint not null default 1,
  primary key (user_id, id)
);

-- 9. Vision Board & Give-It-A-Year Goals (photos live separately in private Storage `goal-photos`)
create table if not exists public.goals (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  title text not null,
  why text not null default '',
  category text not null default 'Growth',
  year text not null default '2026',
  step text not null default '',
  milestones jsonb not null default '[]'::jsonb,
  photo_id text not null default '',
  photo_path text not null default '',
  field_revs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision bigint not null default 1,
  primary key (user_id, id)
);

-- 10. Weekly Resets (flexible prompt answers per week)
create table if not exists public.weekly_resets (
  user_id uuid not null references auth.users(id) on delete cascade,
  week_key text not null,
  answers jsonb not null default '{}'::jsonb,
  field_revs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision bigint not null default 1,
  primary key (user_id, week_key)
);

-- 11. Durable Per-User Outbox Idempotency + Incremental Pull Cursor Log
create table if not exists public.change_log (
  seq bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  op_id text not null,
  entity text not null,
  record_id text not null,
  action text not null,
  payload jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  revision bigint not null default 1,
  created_at timestamptz not null default now(),
  unique (user_id, op_id)
);

create index if not exists idx_change_log_user_seq on public.change_log(user_id, seq);

-- Enable Strict Row-Level Security on ALL user tables
alter table public.planner_profiles enable row level security;
alter table public.tasks enable row level security;
alter table public.habits enable row level security;
alter table public.habit_checkins enable row level security;
alter table public.daily_logs enable row level security;
alter table public.completed_pomodoros enable row level security;
alter table public.books enable row level security;
alter table public.expenses enable row level security;
alter table public.goals enable row level security;
alter table public.weekly_resets enable row level security;
alter table public.change_log enable row level security;

create policy "own_planner_profiles" on public.planner_profiles for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_tasks" on public.tasks for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_habits" on public.habits for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_habit_checkins" on public.habit_checkins for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_daily_logs" on public.daily_logs for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_completed_pomodoros" on public.completed_pomodoros for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_books" on public.books for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_expenses" on public.expenses for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_goals" on public.goals for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_weekly_resets" on public.weekly_resets for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_change_log" on public.change_log for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Private Storage bucket for compressed vision-board photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('goal-photos', 'goal-photos', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = 3145728;

create policy "goal_photos_read_own" on storage.objects
  for select using (bucket_id = 'goal-photos' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "goal_photos_insert_own" on storage.objects
  for insert with check (bucket_id = 'goal-photos' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "goal_photos_update_own" on storage.objects
  for update using (bucket_id = 'goal-photos' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "goal_photos_delete_own" on storage.objects
  for delete using (bucket_id = 'goal-photos' and auth.uid()::text = (storage.foldername(name))[1]);

-- Incremental pull RPC (SECURITY INVOKER respects RLS strictly)
create or replace function public.pull_daybloom_changes(p_after_seq bigint default 0)
returns jsonb
language plpgsql
security invoker
as $$
declare
  v_uid uuid := auth.uid();
  v_max_seq bigint := coalesce(p_after_seq, 0);
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;
  select coalesce(max(seq), v_max_seq), coalesce(jsonb_agg(jsonb_build_object(
    'seq', c.seq,
    'opId', c.op_id,
    'entity', c.entity,
    'recordId', c.record_id,
    'action', c.action,
    'payload', c.payload,
    'deletedAt', c.deleted_at,
    'revision', c.revision,
    'createdAt', c.created_at
  ) order by c.seq asc), '[]'::jsonb)
  into v_max_seq, v_items
  from public.change_log c
  where c.user_id = v_uid and c.seq > coalesce(p_after_seq, 0);

  return jsonb_build_object('cursor', v_max_seq, 'changes', v_items);
end;
$$;

-- Atomic batched idempotent op processor with field-level merge, additive deltas, tombstones & revision conflicts
create or replace function public.apply_daybloom_ops(p_ops jsonb)
returns jsonb
language plpgsql
security invoker
as $$
declare
  v_uid uuid := auth.uid();
  v_op jsonb;
  v_op_id text;
  v_entity text;
  v_record_id text;
  v_action text;
  v_base_rev bigint;
  v_fields jsonb;
  v_deltas jsonb;
  v_rev bigint;
  v_acked text[] := array[]::text[];
  v_conflicts jsonb := '[]'::jsonb;
  v_max_seq bigint := 0;
  v_cur_seq bigint;
  v_del_ts timestamptz;
  v_existing_rev bigint;
  v_existing_del timestamptz;
  v_final_water int;
  v_final_breath int;
  v_final_page int;
  v_resolved_payload jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  for v_op in select * from jsonb_array_elements(coalesce(p_ops, '[]'::jsonb))
  loop
    v_op_id := v_op->>'opId';
    v_entity := v_op->>'entity';
    v_record_id := v_op->>'recordId';
    v_action := coalesce(v_op->>'action', 'upsert');
    v_base_rev := coalesce((v_op->>'baseRevision')::bigint, 0);
    v_fields := coalesce(v_op->'fields', '{}'::jsonb);
    v_deltas := coalesce(v_op->'deltas', '{}'::jsonb);
    v_del_ts := case when v_action = 'delete' then coalesce((v_op->>'deletedAt')::timestamptz, now()) else null end;

    if exists(select 1 from public.change_log where user_id = v_uid and op_id = v_op_id) then
      v_acked := array_append(v_acked, v_op_id);
      continue;
    end if;

    v_rev := greatest(v_base_rev + 1, 1);

    if v_entity = 'planner_profile' then
      insert into public.planner_profiles (
        user_id, display_name, theme, scene, daylight, budget, week_mode, week_mode_chosen,
        snap15, vision_mode, breath_quote, active_book_id, forecast, tracker_config, timer_prefs, audio_prefs, revision
      )
      values (
        v_uid,
        coalesce(v_fields->>'profile', 'Sai'),
        coalesce(v_fields->>'theme', 'cream'),
        coalesce(v_fields->>'scene', 'pond'),
        coalesce((v_fields->>'daylight')::boolean, false),
        coalesce((v_fields->>'budget')::numeric, 0),
        coalesce(v_fields->>'weekMode', 'compact'),
        coalesce((v_fields->>'weekModeChosen')::boolean, false),
        coalesce((v_fields->>'snap15')::boolean, true),
        coalesce(v_fields->>'visionMode', 'goals'),
        coalesce(v_fields->>'breathQuote', ''),
        coalesce(v_fields->>'activeBookId', ''),
        coalesce(v_fields->'forecast', '{"minutes":30,"pages":15}'::jsonb),
        coalesce(v_fields->'trackerConfig', '{}'::jsonb),
        coalesce(v_fields->'timerPrefs', '{"focus":25,"short":5,"long":15,"breathMinutes":1}'::jsonb),
        coalesce(v_fields->'audioPrefs', '{"masterMute":false,"chimeEnabled":true,"sfxEnabled":true,"ambienceEnabled":false,"volume":0.65}'::jsonb),
        1
      )
      on conflict (user_id) do update set
        display_name = coalesce(v_fields->>'profile', planner_profiles.display_name),
        theme = coalesce(v_fields->>'theme', planner_profiles.theme),
        scene = coalesce(v_fields->>'scene', planner_profiles.scene),
        daylight = coalesce((v_fields->>'daylight')::boolean, planner_profiles.daylight),
        budget = coalesce((v_fields->>'budget')::numeric, planner_profiles.budget),
        week_mode = coalesce(v_fields->>'weekMode', planner_profiles.week_mode),
        week_mode_chosen = coalesce((v_fields->>'weekModeChosen')::boolean, planner_profiles.week_mode_chosen),
        snap15 = coalesce((v_fields->>'snap15')::boolean, planner_profiles.snap15),
        vision_mode = coalesce(v_fields->>'visionMode', planner_profiles.vision_mode),
        breath_quote = coalesce(v_fields->>'breathQuote', planner_profiles.breath_quote),
        active_book_id = coalesce(v_fields->>'activeBookId', planner_profiles.active_book_id),
        forecast = case when v_fields ? 'forecast' then v_fields->'forecast' else planner_profiles.forecast end,
        tracker_config = case when v_fields ? 'trackerConfig' then v_fields->'trackerConfig' else planner_profiles.tracker_config end,
        timer_prefs = case when v_fields ? 'timerPrefs' then v_fields->'timerPrefs' else planner_profiles.timer_prefs end,
        audio_prefs = case when v_fields ? 'audioPrefs' then v_fields->'audioPrefs' else planner_profiles.audio_prefs end,
        revision = planner_profiles.revision + 1,
        updated_at = now()
      returning revision into v_rev;

    elsif v_entity = 'tasks' then
      select revision, deleted_at into v_existing_rev, v_existing_del from public.tasks where user_id = v_uid and id = v_record_id;
      if v_existing_del is not null and v_action <> 'delete' and coalesce(v_existing_rev, 0) > v_base_rev then
        v_conflicts := v_conflicts || jsonb_build_object('entity', 'tasks', 'recordId', v_record_id, 'reason', 'tombstoned');
        v_acked := array_append(v_acked, v_op_id);
        continue;
      end if;
      insert into public.tasks (user_id, id, day, title, done, time, minutes, priority, deleted_at, revision, updated_at)
      values (
        v_uid, v_record_id,
        coalesce(v_fields->>'day', ''),
        coalesce(v_fields->>'title', 'Task'),
        coalesce((v_fields->>'done')::boolean, false),
        coalesce(v_fields->>'time', ''),
        coalesce((v_fields->>'minutes')::int, 30),
        coalesce(v_fields->>'priority', ''),
        v_del_ts, 1, now()
      )
      on conflict (user_id, id) do update set
        day = coalesce(v_fields->>'day', tasks.day),
        title = coalesce(v_fields->>'title', tasks.title),
        done = coalesce((v_fields->>'done')::boolean, tasks.done),
        time = coalesce(v_fields->>'time', tasks.time),
        minutes = coalesce((v_fields->>'minutes')::int, tasks.minutes),
        priority = coalesce(v_fields->>'priority', tasks.priority),
        deleted_at = coalesce(v_del_ts, tasks.deleted_at),
        revision = tasks.revision + 1,
        updated_at = now()
      returning revision into v_rev;

    elsif v_entity = 'habits' then
      select revision, deleted_at into v_existing_rev, v_existing_del from public.habits where user_id = v_uid and id = v_record_id;
      if v_existing_del is not null and v_action <> 'delete' and coalesce(v_existing_rev, 0) > v_base_rev then
        v_conflicts := v_conflicts || jsonb_build_object('entity', 'habits', 'recordId', v_record_id, 'reason', 'tombstoned');
        v_acked := array_append(v_acked, v_op_id);
        continue;
      end if;
      insert into public.habits (user_id, id, title, icon, color, flower, hidden, archived, deleted_at, revision, updated_at)
      values (
        v_uid, v_record_id,
        coalesce(v_fields->>'title', 'Habit'),
        coalesce(v_fields->>'icon', 'sparkles'),
        coalesce(v_fields->>'color', ''),
        (v_fields->>'flower')::int,
        coalesce((v_fields->>'hidden')::boolean, false),
        coalesce((v_fields->>'archived')::boolean, false),
        v_del_ts, 1, now()
      )
      on conflict (user_id, id) do update set
        title = coalesce(v_fields->>'title', habits.title),
        icon = coalesce(v_fields->>'icon', habits.icon),
        color = coalesce(v_fields->>'color', habits.color),
        flower = case when v_fields ? 'flower' then (v_fields->>'flower')::int else habits.flower end,
        hidden = coalesce((v_fields->>'hidden')::boolean, habits.hidden),
        archived = coalesce((v_fields->>'archived')::boolean, habits.archived),
        deleted_at = coalesce(v_del_ts, habits.deleted_at),
        revision = habits.revision + 1,
        updated_at = now()
      returning revision into v_rev;

    elsif v_entity = 'habit_checkins' then
      insert into public.habit_checkins (user_id, habit_id, day, completed, deleted_at, revision, updated_at)
      values (
        v_uid,
        coalesce(v_fields->>'habitId', split_part(v_record_id, '|', 1)),
        coalesce(v_fields->>'day', split_part(v_record_id, '|', 2)),
        coalesce((v_fields->>'completed')::boolean, true),
        case when coalesce((v_fields->>'completed')::boolean, true) = false then coalesce(v_del_ts, now()) else null end,
        1, now()
      )
      on conflict (user_id, habit_id, day) do update set
        completed = coalesce((v_fields->>'completed')::boolean, habit_checkins.completed),
        deleted_at = case when coalesce((v_fields->>'completed')::boolean, true) = false then coalesce(v_del_ts, now()) else null end,
        revision = habit_checkins.revision + 1,
        updated_at = now()
      returning revision into v_rev;

    elsif v_entity = 'daily_logs' then
      insert into public.daily_logs (user_id, day, water, water_goal, sleep, mood, tags, note, breath, pomodoros, cat_pets, deleted_at, revision, updated_at)
      values (
        v_uid, v_record_id,
        greatest(0, coalesce((v_deltas->>'water')::int, (v_fields->>'water')::int, 0)),
        (v_fields->>'waterGoal')::int,
        (v_fields->>'sleep')::numeric,
        (v_fields->>'mood')::int,
        coalesce(v_fields->'tags', '[]'::jsonb),
        coalesce(v_fields->>'note', ''),
        greatest(0, coalesce((v_deltas->>'breath')::int, (v_fields->>'breath')::int, 0)),
        greatest(0, coalesce((v_fields->>'pomodoros')::int, 0)),
        greatest(0, coalesce((v_fields->>'catPets')::int, 0)),
        v_del_ts, 1, now()
      )
      on conflict (user_id, day) do update set
        water = case
          when v_deltas ? 'water' then greatest(0, least(99, daily_logs.water + (v_deltas->>'water')::int))
          when v_fields ? 'water' then greatest(0, least(99, (v_fields->>'water')::int))
          else daily_logs.water
        end,
        water_goal = case when v_fields ? 'waterGoal' then (v_fields->>'waterGoal')::int else daily_logs.water_goal end,
        sleep = case when v_fields ? 'sleep' then (v_fields->>'sleep')::numeric else daily_logs.sleep end,
        mood = case when v_fields ? 'mood' then (v_fields->>'mood')::int else daily_logs.mood end,
        tags = case when v_fields ? 'tags' then coalesce(v_fields->'tags', '[]'::jsonb) else daily_logs.tags end,
        note = coalesce(v_fields->>'note', daily_logs.note),
        breath = case
          when v_deltas ? 'breath' then greatest(0, least(240, daily_logs.breath + (v_deltas->>'breath')::int))
          when v_fields ? 'breath' then greatest(0, least(240, (v_fields->>'breath')::int))
          else daily_logs.breath
        end,
        pomodoros = case when v_fields ? 'pomodoros' then greatest(daily_logs.pomodoros, coalesce((v_fields->>'pomodoros')::int, 0)) else daily_logs.pomodoros end,
        cat_pets = case when v_fields ? 'catPets' then greatest(daily_logs.cat_pets, coalesce((v_fields->>'catPets')::int, 0)) else daily_logs.cat_pets end,
        revision = daily_logs.revision + 1,
        updated_at = now()
      returning revision, water, breath into v_rev, v_final_water, v_final_breath;

    elsif v_entity = 'completed_pomodoros' then
      insert into public.completed_pomodoros (user_id, session_id, started_day, mode, minutes, task_id, completed_at, revision)
      values (
        v_uid, v_record_id,
        coalesce(v_fields->>'startedDay', ''),
        coalesce(v_fields->>'mode', 'focus'),
        coalesce((v_fields->>'minutes')::int, 25),
        coalesce(v_fields->>'taskId', ''),
        coalesce((v_fields->>'completedAt')::bigint, 0),
        1
      )
      on conflict (user_id, session_id) do nothing;

    elsif v_entity = 'books' then
      select revision, deleted_at into v_existing_rev, v_existing_del from public.books where user_id = v_uid and id = v_record_id;
      if v_existing_del is not null and v_action <> 'delete' and coalesce(v_existing_rev, 0) > v_base_rev then
        v_conflicts := v_conflicts || jsonb_build_object('entity', 'books', 'recordId', v_record_id, 'reason', 'tombstoned');
        v_acked := array_append(v_acked, v_op_id);
        continue;
      end if;
      insert into public.books (user_id, id, title, author, total, page, color, rating, note, updated_at_ms, deleted_at, revision, updated_at)
      values (
        v_uid, v_record_id,
        coalesce(v_fields->>'title', 'Book'),
        coalesce(v_fields->>'author', ''),
        greatest(1, coalesce((v_fields->>'total')::int, 250)),
        greatest(0, coalesce((v_deltas->>'page')::int, (v_fields->>'page')::int, 0)),
        coalesce((v_fields->>'color')::int, 0),
        coalesce((v_fields->>'rating')::int, 0),
        coalesce(v_fields->>'note', ''),
        coalesce((v_fields->>'updatedAt')::bigint, 0),
        v_del_ts, 1, now()
      )
      on conflict (user_id, id) do update set
        title = coalesce(v_fields->>'title', books.title),
        author = coalesce(v_fields->>'author', books.author),
        total = coalesce((v_fields->>'total')::int, books.total),
        page = case
          when v_deltas ? 'page' then greatest(0, least(books.total, books.page + (v_deltas->>'page')::int))
          when v_fields ? 'page' then greatest(0, least(books.total, (v_fields->>'page')::int))
          else books.page
        end,
        color = coalesce((v_fields->>'color')::int, books.color),
        rating = coalesce((v_fields->>'rating')::int, books.rating),
        note = coalesce(v_fields->>'note', books.note),
        updated_at_ms = coalesce((v_fields->>'updatedAt')::bigint, books.updated_at_ms),
        deleted_at = coalesce(v_del_ts, books.deleted_at),
        revision = books.revision + 1,
        updated_at = now()
      returning revision, page into v_rev, v_final_page;

    elsif v_entity = 'expenses' then
      insert into public.expenses (user_id, id, title, amount, currency, day, deleted_at, revision, updated_at)
      values (
        v_uid, v_record_id,
        coalesce(v_fields->>'title', 'Expense'),
        coalesce((v_fields->>'amount')::numeric, 0),
        coalesce(v_fields->>'currency', 'INR'),
        coalesce(v_fields->>'day', ''),
        v_del_ts, 1, now()
      )
      on conflict (user_id, id) do update set
        title = coalesce(v_fields->>'title', expenses.title),
        amount = coalesce((v_fields->>'amount')::numeric, expenses.amount),
        currency = coalesce(v_fields->>'currency', expenses.currency),
        day = coalesce(v_fields->>'day', expenses.day),
        deleted_at = coalesce(v_del_ts, expenses.deleted_at),
        revision = expenses.revision + 1,
        updated_at = now()
      returning revision into v_rev;

    elsif v_entity = 'goals' then
      insert into public.goals (user_id, id, title, why, category, year, step, milestones, photo_id, photo_path, deleted_at, revision, updated_at)
      values (
        v_uid, v_record_id,
        coalesce(v_fields->>'title', 'Goal'),
        coalesce(v_fields->>'why', ''),
        coalesce(v_fields->>'category', 'Growth'),
        coalesce(v_fields->>'year', '2026'),
        coalesce(v_fields->>'step', ''),
        coalesce(v_fields->'milestones', '[]'::jsonb),
        coalesce(v_fields->>'photoId', ''),
        coalesce(v_fields->>'photoPath', ''),
        v_del_ts, 1, now()
      )
      on conflict (user_id, id) do update set
        title = coalesce(v_fields->>'title', goals.title),
        why = coalesce(v_fields->>'why', goals.why),
        category = coalesce(v_fields->>'category', goals.category),
        year = coalesce(v_fields->>'year', goals.year),
        step = coalesce(v_fields->>'step', goals.step),
        milestones = case when v_fields ? 'milestones' then v_fields->'milestones' else goals.milestones end,
        photo_id = coalesce(v_fields->>'photoId', goals.photo_id),
        photo_path = coalesce(v_fields->>'photoPath', goals.photo_path),
        deleted_at = coalesce(v_del_ts, goals.deleted_at),
        revision = goals.revision + 1,
        updated_at = now()
      returning revision into v_rev;

    elsif v_entity = 'weekly_resets' then
      insert into public.weekly_resets (user_id, week_key, answers, deleted_at, revision, updated_at)
      values (v_uid, v_record_id, v_fields, v_del_ts, 1, now())
      on conflict (user_id, week_key) do update set
        answers = weekly_resets.answers || v_fields,
        deleted_at = coalesce(v_del_ts, weekly_resets.deleted_at),
        revision = weekly_resets.revision + 1,
        updated_at = now()
      returning revision into v_rev;
    end if;

    v_resolved_payload := v_fields;
    if v_entity = 'daily_logs' and (v_deltas ? 'water') then
      v_resolved_payload := v_resolved_payload || jsonb_build_object('water', coalesce(v_final_water, 0));
    end if;
    if v_entity = 'daily_logs' and (v_deltas ? 'breath') then
      v_resolved_payload := v_resolved_payload || jsonb_build_object('breath', coalesce(v_final_breath, 0));
    end if;
    if v_entity = 'books' and (v_deltas ? 'page') then
      v_resolved_payload := v_resolved_payload || jsonb_build_object('page', coalesce(v_final_page, 0));
    end if;

    insert into public.change_log (user_id, op_id, entity, record_id, action, payload, deleted_at, revision)
    values (
      v_uid,
      v_op_id,
      v_entity,
      v_record_id,
      v_action,
      v_resolved_payload,
      v_del_ts,
      v_rev
    )
    returning seq into v_cur_seq;

    v_max_seq := greatest(v_max_seq, v_cur_seq);
    v_acked := array_append(v_acked, v_op_id);
  end loop;

  return jsonb_build_object(
    'ackedOpIds', to_jsonb(v_acked),
    'cursor', v_max_seq,
    'conflicts', v_conflicts
  );
end;
$$;
