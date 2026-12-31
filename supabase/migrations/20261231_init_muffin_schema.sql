-- Muffin Supabase Postgres schema (synced to project yvhjijmeaxtkvfbgyjrl)

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  opening_balance numeric(14,2) not null default 0,
  tour_completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type text not null check (type in ('income', 'expense', 'investment')),
  date date not null,
  category text not null,
  amount numeric(14,2) not null,
  investment_type text,
  comment text not null default '',
  linked_transaction_id uuid references public.transactions(id) on delete set null,
  legacy_row_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_transactions_user_date
  on public.transactions (user_id, date desc);
create index if not exists idx_transactions_user_type_date
  on public.transactions (user_id, type, date desc);
create index if not exists idx_transactions_linked_tx
  on public.transactions (linked_transaction_id)
  where linked_transaction_id is not null;
create unique index if not exists idx_transactions_user_legacy_row_id
  on public.transactions (user_id, legacy_row_id)
  where legacy_row_id is not null;

drop trigger if exists trg_transactions_updated_at on public.transactions;
create trigger trg_transactions_updated_at
  before update on public.transactions
  for each row execute function public.set_updated_at();

create table if not exists public.recipe_investments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type text not null,
  amount numeric(14,2) not null default 0 check (amount >= 0),
  legacy_id text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_recipe_investments_user_order
  on public.recipe_investments (user_id, sort_order asc, created_at asc);

drop trigger if exists trg_recipe_investments_updated_at on public.recipe_investments;
create trigger trg_recipe_investments_updated_at
  before update on public.recipe_investments
  for each row execute function public.set_updated_at();

create table if not exists public.recurring_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  type text not null check (type in ('income', 'expense', 'investment')),
  category text not null,
  amount numeric(14,2) not null default 0 check (amount >= 0),
  investment_type text,
  day_of_month smallint not null check (day_of_month between 1 and 31),
  comment text,
  active boolean not null default true,
  auto_prompt boolean not null default true,
  last_logged_month text check (last_logged_month is null or last_logged_month ~ '^\d{4}-\d{2}$'),
  end_date text check (end_date is null or end_date ~ '^\d{4}-\d{2}(-\d{2})?$'),
  legacy_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_recurring_rules_user_day
  on public.recurring_rules (user_id, day_of_month asc);
create unique index if not exists idx_recurring_rules_user_legacy_id
  on public.recurring_rules (user_id, legacy_id)
  where legacy_id is not null;

drop trigger if exists trg_recurring_rules_updated_at on public.recurring_rules;
create trigger trg_recurring_rules_updated_at
  before update on public.recurring_rules
  for each row execute function public.set_updated_at();

revoke all on table public.profiles from anon, public;
revoke all on table public.transactions from anon, public;
revoke all on table public.recipe_investments from anon, public;
revoke all on table public.recurring_rules from anon, public;

grant select, insert, update, delete on table public.profiles to authenticated;
grant select, insert, update, delete on table public.transactions to authenticated;
grant select, insert, update, delete on table public.recipe_investments to authenticated;
grant select, insert, update, delete on table public.recurring_rules to authenticated;

alter table public.profiles enable row level security;
alter table public.transactions enable row level security;
alter table public.recipe_investments enable row level security;
alter table public.recurring_rules enable row level security;

create policy "profiles_select_own" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check ((select auth.uid()) = id);
create policy "profiles_update_own" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy "profiles_delete_own" on public.profiles
  for delete to authenticated using ((select auth.uid()) = id);

create policy "transactions_select_own" on public.transactions
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "transactions_insert_own" on public.transactions
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "transactions_update_own" on public.transactions
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "transactions_delete_own" on public.transactions
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "recipe_investments_select_own" on public.recipe_investments
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "recipe_investments_insert_own" on public.recipe_investments
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "recipe_investments_update_own" on public.recipe_investments
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "recipe_investments_delete_own" on public.recipe_investments
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "recurring_rules_select_own" on public.recurring_rules
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "recurring_rules_insert_own" on public.recurring_rules
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "recurring_rules_update_own" on public.recurring_rules
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "recurring_rules_delete_own" on public.recurring_rules
  for delete to authenticated using ((select auth.uid()) = user_id);

create schema if not exists private;
revoke all on schema private from anon, authenticated, public;

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id)
  values (new.id)
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke execute on function private.handle_new_user() from anon, authenticated, public;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create or replace function public.replace_recipe_config(
  p_opening_balance numeric,
  p_investments jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_item jsonb;
  v_idx integer := 0;
  v_type text;
  v_amount numeric;
  v_legacy_id text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  insert into public.profiles (id, opening_balance)
  values (v_uid, coalesce(p_opening_balance, 0))
  on conflict (id) do update
    set opening_balance = excluded.opening_balance,
        updated_at = now();

  delete from public.recipe_investments where user_id = v_uid;

  if p_investments is not null and jsonb_typeof(p_investments) = 'array' then
    for v_item in select * from jsonb_array_elements(p_investments)
    loop
      v_type := btrim(coalesce(v_item->>'type', ''));
      v_amount := greatest(0, coalesce((v_item->>'amount')::numeric, 0));
      v_legacy_id := nullif(btrim(coalesce(v_item->>'id', '')), '');
      if v_type <> '' or v_amount > 0 then
        insert into public.recipe_investments (user_id, type, amount, legacy_id, sort_order)
        values (
          v_uid,
          case when v_type <> '' then v_type else 'Investment' end,
          v_amount,
          v_legacy_id,
          v_idx
        );
        v_idx := v_idx + 1;
      end if;
    end loop;
  end if;
end;
$$;

revoke execute on function public.replace_recipe_config(numeric, jsonb) from anon, public;
grant execute on function public.replace_recipe_config(numeric, jsonb) to authenticated;

create or replace function public.save_transaction_atomic(
  p_id uuid default null,
  p_type text default 'expense',
  p_date date default current_date,
  p_category text default '',
  p_amount numeric default 0,
  p_investment_type text default null,
  p_comment text default '',
  p_deduct_from_allowance boolean default false,
  p_pl_type text default null,
  p_pl_amount numeric default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_tx public.transactions%rowtype;
  v_existing_pl public.transactions%rowtype;
  v_has_pl boolean := false;
  v_pl_tx_type text;
  v_pl_suffix text;
  v_pl_category text;
  v_pl_comment text;
  v_pl_action text := null;
  v_remaining numeric;
  v_deduct numeric;
  v_allowance record;
  v_note text;
  v_month_start date;
  v_month_end date;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_type not in ('income', 'expense', 'investment') then
    raise exception 'Invalid transaction type: %', p_type using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.transactions (
      user_id, type, date, category, amount, investment_type, comment
    )
    values (
      v_uid,
      p_type,
      p_date,
      btrim(p_category),
      p_amount,
      case when p_type = 'investment' then nullif(btrim(coalesce(p_investment_type, '')), '') else null end,
      coalesce(p_comment, '')
    )
    returning * into v_tx;
  else
    update public.transactions
    set
      type = p_type,
      date = p_date,
      category = btrim(p_category),
      amount = p_amount,
      investment_type = case when p_type = 'investment' then nullif(btrim(coalesce(p_investment_type, '')), '') else null end,
      comment = coalesce(p_comment, '')
    where id = p_id and user_id = v_uid
    returning * into v_tx;

    if not found then
      raise exception 'Transaction not found' using errcode = 'P0002';
    end if;
  end if;

  if p_id is null and p_type = 'expense' and coalesce(p_deduct_from_allowance, false) and p_amount > 0 then
    v_remaining := p_amount;
    v_month_start := date_trunc('month', p_date)::date;
    v_month_end := (v_month_start + interval '1 month')::date;

    for v_allowance in
      select id, date, category, amount, comment
      from public.transactions
      where user_id = v_uid
        and id <> v_tx.id
        and type = 'expense'
        and date >= v_month_start
        and date < v_month_end
        and amount > 0
        and lower(regexp_replace(btrim(category), '[^a-z0-9]+', '', 'g')) in ('allowanceself', 'allowance', 'selfallowance')
      order by date desc, created_at desc
      for update
    loop
      exit when v_remaining <= 0;
      v_deduct := least(v_remaining, v_allowance.amount);
      v_note := format('[Deducted ₹%s for "%s" on %s]', trim(to_char(v_deduct, 'FM999,999,999,990.##')), btrim(p_category), to_char(p_date, 'YYYY-MM-DD'));

      update public.transactions
      set
        amount = v_allowance.amount - v_deduct,
        comment = case
          when coalesce(btrim(v_allowance.comment), '') = '' then v_note
          else v_allowance.comment || E'\n' || v_note
        end
      where id = v_allowance.id and user_id = v_uid;

      v_remaining := v_remaining - v_deduct;
    end loop;
  end if;

  select * into v_existing_pl
  from public.transactions
  where user_id = v_uid and linked_transaction_id = v_tx.id
  limit 1;
  v_has_pl := found;

  if p_type = 'investment' and p_amount < 0 and p_pl_type in ('profit', 'loss') and coalesce(p_pl_amount, 0) > 0 then
    v_pl_tx_type := case when p_pl_type = 'profit' then 'income' else 'expense' end;
    v_pl_suffix := case when p_pl_type = 'profit' then 'Profit' else 'Loss' end;
    v_pl_category := btrim(p_category) || ' - ' || v_pl_suffix;
    v_pl_comment := case
      when btrim(coalesce(p_comment, '')) <> '' then btrim(p_comment) || ' - ' || v_pl_suffix
      else v_pl_category
    end;

    if v_has_pl then
      v_pl_action := case when v_existing_pl.type = v_pl_tx_type then 'updated' else 'flipped' end;
      update public.transactions
      set
        type = v_pl_tx_type,
        date = p_date,
        category = v_pl_category,
        amount = p_pl_amount,
        investment_type = null,
        comment = v_pl_comment
      where id = v_existing_pl.id and user_id = v_uid;
    else
      v_pl_action := 'added';
      insert into public.transactions (
        user_id, type, date, category, amount, investment_type, comment, linked_transaction_id
      )
      values (
        v_uid, v_pl_tx_type, p_date, v_pl_category, p_pl_amount, null, v_pl_comment, v_tx.id
      );
    end if;
  elsif v_has_pl then
    v_pl_action := 'removed';
    delete from public.transactions
    where id = v_existing_pl.id and user_id = v_uid;
  end if;

  return jsonb_build_object(
    'transactionId', v_tx.id,
    'plAction', v_pl_action,
    'plType', case when v_pl_action in ('added', 'updated', 'flipped') then p_pl_type else null end
  );
end;
$$;

revoke execute on function public.save_transaction_atomic(uuid, text, date, text, numeric, text, text, boolean, text, numeric) from anon, public;
grant execute on function public.save_transaction_atomic(uuid, text, date, text, numeric, text, text, boolean, text, numeric) to authenticated;

create or replace function public.replace_recurring_rules(p_rules jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_item jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  delete from public.recurring_rules where user_id = v_uid;

  if p_rules is not null and jsonb_typeof(p_rules) = 'array' then
    for v_item in select * from jsonb_array_elements(p_rules)
    loop
      insert into public.recurring_rules (
        user_id, name, type, category, amount, investment_type,
        day_of_month, comment, active, auto_prompt, last_logged_month, end_date, legacy_id
      )
      values (
        v_uid,
        btrim(coalesce(v_item->>'name', 'Recurring')),
        case when (v_item->>'type') in ('income', 'expense', 'investment') then v_item->>'type' else 'expense' end,
        btrim(coalesce(v_item->>'category', 'Expense')),
        greatest(0, coalesce((v_item->>'amount')::numeric, 0)),
        nullif(btrim(coalesce(v_item->>'investmentType', '')), ''),
        least(31, greatest(1, coalesce((v_item->>'dayOfMonth')::int, 1))),
        nullif(btrim(coalesce(v_item->>'comment', '')), ''),
        coalesce((v_item->>'active')::boolean, true),
        coalesce((v_item->>'autoPrompt')::boolean, true),
        nullif(btrim(coalesce(v_item->>'lastLoggedMonth', '')), ''),
        nullif(btrim(coalesce(v_item->>'endDate', '')), ''),
        nullif(btrim(coalesce(v_item->>'id', '')), '')
      );
    end loop;
  end if;
end;
$$;

revoke execute on function public.replace_recurring_rules(jsonb) from anon, public;
grant execute on function public.replace_recurring_rules(jsonb) to authenticated;
