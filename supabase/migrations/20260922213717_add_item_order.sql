alter table public.checkoff_todo_items_v1 add column checkoff_position bigint;
with ranked as (
  select checkoff_id, row_number() over (order by lower(checkoff_name), checkoff_id) as position
  from public.checkoff_todo_items_v1
)
update public.checkoff_todo_items_v1 i set checkoff_position = r.position from ranked r where i.checkoff_id = r.checkoff_id;
alter table public.checkoff_todo_items_v1 alter column checkoff_position set not null;
create index checkoff_items_position_idx_v1 on public.checkoff_todo_items_v1 (checkoff_position, checkoff_id);

create function public.checkoff_prepend_item_v1() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(732401);
  select coalesce(min(checkoff_position), 1) - 1 into new.checkoff_position from public.checkoff_todo_items_v1;
  return new;
end;
$$;
revoke all on function public.checkoff_prepend_item_v1() from public;
grant execute on function public.checkoff_prepend_item_v1() to anon, authenticated;
create trigger checkoff_prepend_item_trigger_v1 before insert on public.checkoff_todo_items_v1
for each row execute function public.checkoff_prepend_item_v1();

create function public.checkoff_move_item_v1(item_id uuid, target_id uuid, place_after boolean)
returns void language plpgsql security invoker set search_path = '' as $$
declare target_position bigint;
begin
  perform pg_advisory_xact_lock(732401);
  if item_id = target_id then return; end if;
  select checkoff_position into target_position from public.checkoff_todo_items_v1 where checkoff_id = target_id;
  if target_position is null or not exists (select 1 from public.checkoff_todo_items_v1 where checkoff_id = item_id) then
    raise exception 'This item was removed. Please try again.';
  end if;
  -- Integer ranks are rebuilt atomically, avoiding fractional-rank precision loss.
  with ranked as (
    select checkoff_id, row_number() over (
      order by case when checkoff_id = item_id then target_position else checkoff_position end,
      case when checkoff_id = item_id then case when place_after then 1 else -1 end else 0 end,
      checkoff_id
    ) as position from public.checkoff_todo_items_v1
  )
  update public.checkoff_todo_items_v1 i set checkoff_position = r.position
  from ranked r where i.checkoff_id = r.checkoff_id and i.checkoff_position <> r.position;
end;
$$;
revoke all on function public.checkoff_move_item_v1(uuid, uuid, boolean) from public;
grant execute on function public.checkoff_move_item_v1(uuid, uuid, boolean) to anon, authenticated;
