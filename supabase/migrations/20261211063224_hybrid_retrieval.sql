-- Each report gets its own candidate budget. The caller supplies authorized IDs.
create function public.hybrid_retrieve(query_text text, query_vector extensions.vector,
  model_id text, allowed_docs uuid[], per_report integer default 10)
returns table(chunk_id uuid, document_id uuid, year text, physical_page integer,
  printed_candidate text, evidence text, source_element_id text, bounding_box jsonb,
  vector_rank bigint, lexical_rank bigint, rrf_score double precision)
language sql stable security invoker set search_path = public, extensions as $$
select h.id, d.id, d.report_year, p.physical_page, p.printed_page, c.content,
       s.source_element_id, s.bounding_box, h.v, h.l, h.score
from documents d
cross join lateral (
  with semantic as (
    select id, row_number() over(order by embedding <=> query_vector, id) v
    from document_chunks where document_id=d.id and embedding_model=model_id and embedding is not null
    order by embedding <=> query_vector, id limit 20
  ), lexical as (
    select id, row_number() over(order by ts_rank_cd(search_vector,q) desc,id) l
    from document_chunks, websearch_to_tsquery('english',query_text) q
    where document_id=d.id and search_vector @@ q
    order by ts_rank_cd(search_vector,q) desc,id limit 20
  )
  select id,v,l, (coalesce(1.0/(60+v),0)+coalesce(1.0/(60+l),0))::float8 score
  from semantic full join lexical using(id)
  order by score desc,id limit greatest(1,least(20,per_report))
) h
join document_chunks c on c.id=h.id
join chunk_sources s on s.chunk_id=c.id
join document_pages p on p.id=s.page_id and p.document_id=d.id
where d.id=any(allowed_docs)
order by d.report_year,h.score desc,h.id
$$;
revoke all on function public.hybrid_retrieve(text,extensions.vector,text,uuid[],integer) from public,anon,authenticated;
grant execute on function public.hybrid_retrieve(text,extensions.vector,text,uuid[],integer) to service_role;
