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
