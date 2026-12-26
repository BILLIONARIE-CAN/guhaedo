-- 시군구 이름 밀림 바로잡기 (2026-12-26). 코드·주소는 맞고 이름만 틀려 있었다.
-- 두 번 실행해도 안전하다. 실거래 표(apt_transactions)는 건드리지 않는다.
begin;

insert into briefs (id, data)
select 'region_pop_bak_20261226', data from briefs where id = 'region_pop'
on conflict (id) do nothing;

update apt_map a set sigungu = m.new
from (values
  ('41550','화성시','안성시'), ('41570','광주시','김포시'), ('41610','포천시','광주시'),
  ('41630','여주시','양주시'), ('41650','연천군','포천시'), ('41670','가평군','여주시'),
  ('47750','영덕군','청송군'), ('47770','고령군','영덕군'), ('47820','예천군','청도군'),
  ('47830','봉화군','고령군')) as m(code, old, new)
where a.sigungu_code = m.code and a.sigungu = m.old;

-- 지도 인구·세대 표: 시군구는 이름을 따라 붙었던 숫자를 제 코드로, 읍면동은 이름표만 교체.
-- 청송(47750)·청도(47820)는 맞는 숫자가 없어 지운다(아파트 세대수로 대신 표시된다).
update briefs b set data = jsonb_set(jsonb_set(b.data, '{sigungu}',
    ((b.data->'sigungu') - '47750' - '47820') || jsonb_build_object(
      '41550', b.data->'sigungu'->'41551', '41570', b.data->'sigungu'->'41571',
      '41610', b.data->'sigungu'->'41570', '41630', b.data->'sigungu'->'41631',
      '41650', b.data->'sigungu'->'41610', '41670', b.data->'sigungu'->'41630',
      '47770', b.data->'sigungu'->'47750', '47830', b.data->'sigungu'->'47770')),
  '{dong}', (select jsonb_object_agg(
      case when m.new is null then e.key
           else split_part(e.key,'|',1)||'|'||m.new||'|'||split_part(e.key,'|',3) end, e.value)
    from jsonb_each(b.data->'dong') e
    left join (values
      ('경기도|화성시','안성시'), ('경기도|광주시','김포시'), ('경기도|포천시','광주시'),
      ('경기도|여주시','양주시'), ('경기도|연천군','포천시'), ('경기도|가평군','여주시'),
      ('경상북도|영덕군','청송군'), ('경상북도|고령군','영덕군'), ('경상북도|예천군','청도군'),
      ('경상북도|봉화군','고령군')) as m(old, new)
      on m.old = split_part(e.key,'|',1)||'|'||split_part(e.key,'|',2)))
where b.id = 'region_pop' and b.data->'dong' ? '경기도|광주시|북변동';

commit;

select sigungu_code, sigungu, count(*) from apt_map
where sigungu_code in ('41550','41570','41610','41630','41650','41670','47750','47770','47820','47830')
group by 1,2 order by 1;
