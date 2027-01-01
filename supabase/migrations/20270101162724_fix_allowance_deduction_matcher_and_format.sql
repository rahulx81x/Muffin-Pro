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
        and regexp_replace(lower(btrim(category)), '[^a-z0-9]+', '', 'g') in ('allowanceself', 'allowance', 'selfallowance')
      order by date desc, created_at desc
      for update
    loop
      exit when v_remaining <= 0;
      v_deduct := least(v_remaining, v_allowance.amount);
      v_note := format('[Deducted ₹%s for "%s" on %s]', rtrim(to_char(v_deduct, 'FM999,999,999,990.99'), '.'), btrim(p_category), to_char(p_date, 'YYYY-MM-DD'));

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
