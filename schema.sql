create table public.workspaces (
  id uuid primary key,
  owner uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (length(trim(name)) > 0),
  created_at timestamptz not null default now(),
  unique (id, owner)
);

create table public.topics (
  id uuid primary key,
  owner uuid not null default auth.uid(),
  workspace_id uuid not null,
  parent_id uuid,
  name text not null check (length(trim(name)) > 0),
  notes text not null default '',
  created_at timestamptz not null default now(),
  unique (id, owner),
  unique (id, workspace_id, owner),
  foreign key (workspace_id, owner) references public.workspaces (id, owner) on delete cascade,
  foreign key (parent_id, workspace_id, owner) references public.topics (id, workspace_id, owner) on delete cascade
);

create table public.questions (
  id uuid primary key,
  owner uuid not null default auth.uid() references auth.users on delete cascade,
  prompt text not null check (length(trim(prompt)) > 0),
  answer text not null default '',
  created_at timestamptz not null default now(),
  unique (id, owner)
);

create table public.question_topics (
  question_id uuid not null,
  topic_id uuid not null,
  owner uuid not null default auth.uid(),
  primary key (question_id, topic_id),
  foreign key (question_id, owner) references public.questions (id, owner) on delete cascade,
  foreign key (topic_id, owner) references public.topics (id, owner) on delete cascade
);

alter table public.workspaces enable row level security;
alter table public.topics enable row level security;
alter table public.questions enable row level security;
alter table public.question_topics enable row level security;
create policy own_workspaces on public.workspaces for all to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy own_topics on public.topics for all to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy own_questions on public.questions for all to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy own_question_topics on public.question_topics for all to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));

create function public.save_question(question uuid, body text, solution text, tags uuid[])
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if coalesce(cardinality(tags), 0) = 0 then
    raise exception 'Select at least one topic.';
  end if;
  insert into public.questions (id, prompt, answer) values (question, body, solution)
  on conflict (id) do update set prompt = excluded.prompt, answer = excluded.answer;
  delete from public.question_topics where question_id = question;
  insert into public.question_topics (question_id, topic_id)
    select question, tag from (select distinct unnest(tags) as tag) as selected;
end;
$$;
revoke execute on function public.save_question(uuid, text, text, uuid[]) from public, anon;
grant execute on function public.save_question(uuid, text, text, uuid[]) to authenticated;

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

create or replace function public.import_topic_questions(topic uuid, items jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  with added as (
    insert into public.questions (id, prompt, answer)
    select item.id, item.prompt, coalesce(item.answer, '')
    from pg_catalog.jsonb_to_recordset(items) as item(id uuid, prompt text, answer text)
    returning id
  )
  insert into public.question_topics (question_id, topic_id)
  select added.id, topic from added;
$$;

revoke execute on function public.import_topic_questions(uuid, jsonb) from public, anon;
grant execute on function public.import_topic_questions(uuid, jsonb) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'revision-note-images', 'revision-note-images', false, 5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update set public = excluded.public,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists revision_note_images_insert on storage.objects;
create policy revision_note_images_insert on storage.objects for insert to authenticated
with check (bucket_id = 'revision-note-images' and (storage.foldername(name))[1] = (select auth.uid()::text));

drop policy if exists revision_note_images_select on storage.objects;
create policy revision_note_images_select on storage.objects for select to authenticated
using (bucket_id = 'revision-note-images' and (storage.foldername(name))[1] = (select auth.uid()::text));

drop policy if exists revision_note_images_update on storage.objects;
create policy revision_note_images_update on storage.objects for update to authenticated
using (bucket_id = 'revision-note-images' and (storage.foldername(name))[1] = (select auth.uid()::text))
with check (bucket_id = 'revision-note-images' and (storage.foldername(name))[1] = (select auth.uid()::text));
