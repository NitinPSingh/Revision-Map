create or replace function public.prevent_topic_cycles()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.parent_id is null then
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.workspace_id::text, 0));

  if exists (
    with recursive ancestors(id) as (
      select new.parent_id
      union
      select topic.parent_id
      from public.topics as topic
      join ancestors on ancestors.id = topic.id
      where topic.parent_id is not null
        and topic.workspace_id = new.workspace_id
        and topic.owner = new.owner
    )
    select 1 from ancestors where id = new.id
  ) then
    raise exception 'A topic cannot move under itself or one of its subtopics.';
  end if;

  return new;
end;
$$;

drop trigger if exists prevent_topic_cycles on public.topics;
create trigger prevent_topic_cycles
before insert or update of parent_id on public.topics
for each row execute function public.prevent_topic_cycles();
